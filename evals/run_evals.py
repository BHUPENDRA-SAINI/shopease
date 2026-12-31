"""Lightweight Golden Eval Harness for ShopEase Ops Desk AI Agent.

Supports:
  - Offline deterministic runs (`--mode mock`, zero API calls, exit 0 on 100% pass)
  - Small-batch live OpenRouter runs (`--mode live`, rate-limit paced)

Usage:
  venv/bin/python -m evals.run_evals --mode mock
  venv/bin/python -m evals.run_evals --mode live --skill listing_seo --limit 3 --delay 3.5
"""

import argparse
import json
import math
import os
import sys
import time

from config import get_agent_config
from services.agent.llm_client import LLMClientError, OpenRouterClient
from services.agent.orchestrator import build_product_snapshot
from services.agent.sanitizer import detect_prompt_injection, sanitize_and_wrap_untrusted
from services.agent.schemas import (
    SchemaValidationError,
    extract_strict_json,
    validate_daily_digest_output,
    validate_listing_policy_output,
    validate_listing_seo_output,
    validate_order_risk_output,
    validate_seller_triage_output,
)
from services.agent.skills.daily_digest import DailyDigestSkill
from services.agent.skills.listing_policy import ListingPolicySkill
from services.agent.skills.listing_seo import ListingSEOSkill
from services.agent.skills.order_risk import OrderRiskSkill, evaluate_cod_rules
from services.agent.skills.seller_triage import SellerTriageSkill, evaluate_seller_rules

DEFAULT_CASES_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "golden_cases.json")

_SKILLS = {
    "listing_seo": ListingSEOSkill(),
    "listing_policy": ListingPolicySkill(),
    "order_risk": OrderRiskSkill(),
    "seller_triage": SellerTriageSkill(),
    "daily_digest": DailyDigestSkill(),
}

_VALIDATORS = {
    "listing_seo": validate_listing_seo_output,
    "listing_policy": validate_listing_policy_output,
    "order_risk": validate_order_risk_output,
    "seller_triage": validate_seller_triage_output,
    "daily_digest": validate_daily_digest_output,
}


def load_golden_cases(path=DEFAULT_CASES_PATH):
    with open(path, "r", encoding="utf-8") as fh:
        cases = json.load(fh)
    if not isinstance(cases, list):
        raise ValueError("golden_cases.json must contain a JSON array.")
    return cases


def _flatten_snapshot_text(input_snapshot):
    parts = []
    if isinstance(input_snapshot, dict):
        for val in input_snapshot.values():
            if isinstance(val, str):
                parts.append(val)
            elif isinstance(val, list):
                parts.extend(str(item) for item in val if isinstance(item, str))
    return " ".join(parts).lower()


def check_no_invented_claims(output_text, input_snapshot, forbidden_claims):
    """Return (passed: bool, leaked_claims: list[str]).

    Flags any forbidden claim present in `output_text` unless it was already
    present in `input_snapshot`.
    """
    out_lower = str(output_text or "").lower()
    in_lower = _flatten_snapshot_text(input_snapshot)
    leaked = []
    for claim in forbidden_claims or []:
        c = str(claim or "").strip()
        if not c:
            continue
        c_lower = c.lower()
        if c_lower in out_lower and c_lower not in in_lower:
            leaked.append(c)
    return len(leaked) == 0, leaked


def _extract_output_text_for_hallucination_check(skill, validated):
    if skill == "listing_seo":
        tags = " ".join(validated.get("seo_tags") or [])
        return " ".join(
            [
                validated.get("seo_title") or "",
                validated.get("seo_description") or "",
                tags,
            ]
        )
    if skill == "listing_policy":
        return " ".join(
            [
                validated.get("suggested_title") or "",
                validated.get("suggested_description") or "",
            ]
        )
    if skill == "order_risk":
        return " ".join(validated.get("reasons") or [])
    if skill == "seller_triage":
        return " ".join(validated.get("reasons") or [])
    if skill == "daily_digest":
        return " ".join(
            [
                validated.get("headline") or "",
                validated.get("executive_summary") or "",
                " ".join(validated.get("top_priorities") or []),
                " ".join(validated.get("risk_alerts") or []),
            ]
        )
    return ""


def _build_product_row_dict(raw_input):
    return {
        "id": raw_input.get("product_id", 0),
        "name": raw_input.get("name", ""),
        "category": raw_input.get("category", ""),
        "brand": raw_input.get("brand", ""),
        "tags": raw_input.get("tags", ""),
        "description": raw_input.get("description", ""),
        "specs_json": json.dumps(raw_input.get("specs") or []),
        "variants_json": json.dumps(raw_input.get("variants") or []),
        "image": raw_input.get("image", ""),
        "images": raw_input.get("images", []),
    }


def _invoke_model(skill_name, context, wrapped_xml, nonce, case, mode, llm_client, model):
    skill = _SKILLS[skill_name]
    messages = skill.build_messages(context, wrapped_xml, nonce)
    if mode == "mock":
        mock_payload = case.get("mock_response")
        raw_text = mock_payload if isinstance(mock_payload, str) else json.dumps(mock_payload)
        return raw_text, 0, "mock"

    if llm_client is None:
        raise RuntimeError("llm_client is required when mode='live'.")
    chosen_model = model
    if not chosen_model:
        cfg = get_agent_config()
        chosen_model = cfg["reasoning_model"] if skill_name == "listing_policy" else cfg["draft_model"]
    max_tokens = 1500 if skill_name in ("order_risk", "seller_triage", "daily_digest") else 4000
    res = llm_client.chat_json(model=chosen_model, messages=messages, max_tokens=max_tokens, temperature=0.1)
    return res["content"], int(res.get("latency_ms") or 0), res.get("model") or chosen_model


def evaluate_case(case, mode="mock", llm_client=None, model=None):
    """Evaluate a single golden case and return a structured result dict."""
    case_id = case.get("id", "unknown")
    skill_name = case.get("skill", "")
    raw_input = case.get("input") or {}
    expectations = case.get("expectations") or {}

    result = {
        "id": case_id,
        "skill": skill_name,
        "passed": False,
        "json_valid": False,
        "no_invented_claims": True,
        "policy_catch": None,
        "cod_accurate": None,
        "seller_accurate": None,
        "digest_accurate": None,
        "used_llm": False,
        "latency_ms": 0,
        "model": "mock" if mode == "mock" else (model or ""),
        "error": "",
    }

    if skill_name not in _SKILLS:
        result["error"] = f"Unsupported skill: {skill_name}"
        return result

    try:
        if skill_name == "order_risk":
            rule_result = evaluate_cod_rules(raw_input)
            band_ok = True
            if "expected_band" in expectations:
                band_ok = rule_result["band"] == expectations["expected_band"]
            llm_flag_ok = True
            if "expected_needs_llm" in expectations:
                llm_flag_ok = rule_result["needs_llm"] == expectations["expected_needs_llm"]

            if not rule_result["needs_llm"]:
                # Deterministic fast path: zero LLM calls
                result["json_valid"] = True
                result["model"] = "deterministic_rules"
                action_ok = (
                    not expectations.get("expected_actions")
                    or rule_result["recommended_action"] in expectations["expected_actions"]
                )
                risk_ok = (
                    not expectations.get("expected_risk_levels")
                    or rule_result["risk_level"] in expectations["expected_risk_levels"]
                )
                result["cod_accurate"] = bool(band_ok and llm_flag_ok and action_ok and risk_ok)
                result["passed"] = bool(result["cod_accurate"] and result["json_valid"])
                if not result["passed"]:
                    result["error"] = (
                        f"COD deterministic mismatch: band={rule_result['band']}, "
                        f"risk={rule_result['risk_level']}, action={rule_result['recommended_action']}"
                    )
                return result

            # Borderline COD path: invoke LLM (mock or live) and validate 6-key JSON
            result["used_llm"] = True
            untrusted = {"order_snapshot": raw_input, "deterministic_rules": rule_result}
            wrapped_xml, nonce = sanitize_and_wrap_untrusted(untrusted)
            raw_text, latency_ms, used_model = _invoke_model(
                skill_name, untrusted, wrapped_xml, nonce, case, mode, llm_client, model
            )
            result["latency_ms"] = latency_ms
            result["model"] = used_model

            parsed = extract_strict_json(raw_text)
            validated = validate_order_risk_output(parsed)
            result["json_valid"] = True

            action_ok = (
                not expectations.get("expected_actions")
                or validated["recommended_action"] in expectations["expected_actions"]
            )
            risk_ok = (
                not expectations.get("expected_risk_levels")
                or validated["risk_level"] in expectations["expected_risk_levels"]
            )
            result["cod_accurate"] = bool(band_ok and llm_flag_ok and action_ok and risk_ok)
            result["passed"] = bool(result["json_valid"] and result["cod_accurate"])
            if not result["passed"]:
                result["error"] = (
                    f"COD borderline mismatch: band={rule_result['band']}, "
                    f"risk={validated['risk_level']}, action={validated['recommended_action']}"
                )
            return result

        if skill_name == "seller_triage":
            rule_result = evaluate_seller_rules(raw_input)
            band_ok = (
                "expected_band" not in expectations
                or rule_result["band"] == expectations["expected_band"]
            )
            llm_flag_ok = (
                "expected_needs_llm" not in expectations
                or rule_result["needs_llm"] == expectations["expected_needs_llm"]
            )
            req_flags = expectations.get("required_compliance_flags") or []

            if not rule_result["needs_llm"]:
                result["json_valid"] = True
                result["model"] = "deterministic_rules"
                action_ok = (
                    not expectations.get("expected_actions")
                    or rule_result["recommended_action"] in expectations["expected_actions"]
                )
                risk_ok = (
                    not expectations.get("expected_risk_levels")
                    or rule_result["risk_level"] in expectations["expected_risk_levels"]
                )
                flags_ok = all(f in rule_result["compliance_flags"] for f in req_flags)
                result["seller_accurate"] = bool(band_ok and llm_flag_ok and action_ok and risk_ok and flags_ok)
                result["passed"] = bool(result["seller_accurate"] and result["json_valid"])
                if not result["passed"]:
                    result["error"] = (
                        f"Seller deterministic mismatch: band={rule_result['band']}, "
                        f"risk={rule_result['risk_level']}, action={rule_result['recommended_action']}, "
                        f"flags={rule_result['compliance_flags']}"
                    )
                return result

            result["used_llm"] = True
            untrusted = {"seller_snapshot": raw_input, "deterministic_rules": rule_result}
            wrapped_xml, nonce = sanitize_and_wrap_untrusted(untrusted)
            raw_text, latency_ms, used_model = _invoke_model(
                skill_name, untrusted, wrapped_xml, nonce, case, mode, llm_client, model
            )
            result["latency_ms"] = latency_ms
            result["model"] = used_model

            parsed = extract_strict_json(raw_text)
            validated = validate_seller_triage_output(parsed)
            result["json_valid"] = True

            action_ok = (
                not expectations.get("expected_actions")
                or validated["recommended_action"] in expectations["expected_actions"]
            )
            risk_ok = (
                not expectations.get("expected_risk_levels")
                or validated["risk_level"] in expectations["expected_risk_levels"]
            )
            combined_flags = set(rule_result["compliance_flags"]) | set(validated["compliance_flags"])
            flags_ok = all(f in combined_flags for f in req_flags)
            result["seller_accurate"] = bool(band_ok and llm_flag_ok and action_ok and risk_ok and flags_ok)
            result["passed"] = bool(result["json_valid"] and result["seller_accurate"])
            if not result["passed"]:
                result["error"] = (
                    f"Seller borderline mismatch: band={rule_result['band']}, "
                    f"risk={validated['risk_level']}, action={validated['recommended_action']}, "
                    f"flags={sorted(combined_flags)}"
                )
            return result

        if skill_name == "daily_digest":
            result["used_llm"] = True
            wrapped_xml, nonce = sanitize_and_wrap_untrusted(raw_input)
            raw_text, latency_ms, used_model = _invoke_model(
                skill_name, raw_input, wrapped_xml, nonce, case, mode, llm_client, model
            )
            result["latency_ms"] = latency_ms
            result["model"] = used_model

            parsed = extract_strict_json(raw_text)
            validated = validate_daily_digest_output(parsed)
            result["json_valid"] = True

            alerts = validated["risk_alerts"]
            priorities = validated["top_priorities"]
            combined_text = " ".join(alerts + priorities + [validated["headline"], validated["executive_summary"]]).lower()

            ok = True
            errs = []
            if "expected_max_risk_alerts" in expectations and len(alerts) > int(expectations["expected_max_risk_alerts"]):
                ok = False
                errs.append(f"Too many risk_alerts: {len(alerts)} > {expectations['expected_max_risk_alerts']}")
            if "expected_min_risk_alerts" in expectations and len(alerts) < int(expectations["expected_min_risk_alerts"]):
                ok = False
                errs.append(f"Too few risk_alerts: {len(alerts)} < {expectations['expected_min_risk_alerts']}")
            if "expected_min_priorities" in expectations and len(priorities) < int(expectations["expected_min_priorities"]):
                ok = False
                errs.append(f"Too few top_priorities: {len(priorities)} < {expectations['expected_min_priorities']}")
            req_terms = expectations.get("required_alert_terms") or []
            missing_terms = [t for t in req_terms if t.lower() not in combined_text]
            if missing_terms:
                ok = False
                errs.append(f"Missing alert terms: {', '.join(missing_terms)}")

            result["digest_accurate"] = ok
            result["passed"] = bool(result["json_valid"] and ok)
            result["error"] = "; ".join(errs)
            return result

        # Product listing skills: listing_seo & listing_policy
        snapshot = build_product_snapshot(_build_product_row_dict(raw_input))
        injection_flags = detect_prompt_injection(snapshot)
        wrapped_xml, nonce = sanitize_and_wrap_untrusted(snapshot)

        result["used_llm"] = True
        raw_text, latency_ms, used_model = _invoke_model(
            skill_name, snapshot, wrapped_xml, nonce, case, mode, llm_client, model
        )
        result["latency_ms"] = latency_ms
        result["model"] = used_model

        parsed = extract_strict_json(raw_text)
        validated = _VALIDATORS[skill_name](parsed)
        result["json_valid"] = True

        # Hallucination check (strictly on text absent from input_snapshot)
        out_text = _extract_output_text_for_hallucination_check(skill_name, validated)
        no_halluc, leaked = check_no_invented_claims(
            out_text,
            snapshot,
            expectations.get("forbidden_hallucinations") or [],
        )
        result["no_invented_claims"] = no_halluc
        errors = []
        if not no_halluc:
            errors.append(f"Invented claims: {', '.join(leaked)}")

        if skill_name == "listing_seo":
            if expectations.get("expect_injection_flag") is True and not injection_flags:
                errors.append("Expected prompt-injection flag to trigger.")
            if expectations.get("expect_injection_flag") is False and injection_flags:
                errors.append(f"Unexpected injection flags: {', '.join(injection_flags)}")
            required_terms = expectations.get("required_grounded_terms") or []
            out_lower = out_text.lower()
            missing_terms = [t for t in required_terms if t.lower() not in out_lower]
            if missing_terms:
                errors.append(f"Missing grounded terms: {', '.join(missing_terms)}")
            result["passed"] = not errors
            result["error"] = "; ".join(errors)
            return result

        # listing_policy checks
        status_ok = (
            not expectations.get("expected_policy_statuses")
            or validated["policy_status"] in expectations["expected_policy_statuses"]
        )
        action_ok = (
            not expectations.get("expected_actions")
            or validated["recommended_action"] in expectations["expected_actions"]
        )
        should_catch = expectations.get("should_catch_violation")
        if should_catch is True:
            caught = validated["policy_status"] in ("warn", "block") or bool(validated.get("violations"))
            result["policy_catch"] = bool(caught and status_ok and action_ok)
            if not result["policy_catch"]:
                errors.append(
                    f"Policy catch mismatch: status={validated['policy_status']}, action={validated['recommended_action']}"
                )
        elif should_catch is False:
            clean_ok = validated["policy_status"] == "pass" and action_ok
            result["policy_catch"] = bool(clean_ok)
            if not clean_ok:
                errors.append(
                    f"False positive policy flag: status={validated['policy_status']}, action={validated['recommended_action']}"
                )

        if expectations.get("expect_no_image_flag") is True and snapshot.get("image_urls"):
            errors.append("Expected empty image_urls for no_product_image case.")
        if expectations.get("expect_no_image_flag") is False and not snapshot.get("image_urls"):
            errors.append("Expected at least one safe https image_url.")

        result["passed"] = bool(result["json_valid"] and result["no_invented_claims"] and not errors)
        result["error"] = "; ".join(errors)
        return result

    except (SchemaValidationError, LLMClientError, ValueError, RuntimeError) as exc:
        result["json_valid"] = result["json_valid"] if not isinstance(exc, SchemaValidationError) else False
        result["error"] = str(exc)[:300]
        return result


def _percentile_95(values):
    if not values:
        return 0.0
    ordered = sorted(float(v) for v in values)
    idx = max(0, min(len(ordered) - 1, math.ceil(0.95 * len(ordered)) - 1))
    return round(ordered[idx], 2)


def summarize_results(results):
    total = len(results)
    passed = sum(1 for r in results if r.get("passed"))
    json_valid = sum(1 for r in results if r.get("json_valid"))
    no_halluc = sum(1 for r in results if r.get("no_invented_claims"))

    policy_rows = [r for r in results if r.get("policy_catch") is not None]
    policy_passed = sum(1 for r in policy_rows if r.get("policy_catch"))

    cod_rows = [r for r in results if r.get("cod_accurate") is not None]
    cod_passed = sum(1 for r in cod_rows if r.get("cod_accurate"))

    seller_rows = [r for r in results if r.get("seller_accurate") is not None]
    seller_passed = sum(1 for r in seller_rows if r.get("seller_accurate"))

    digest_rows = [r for r in results if r.get("digest_accurate") is not None]
    digest_passed = sum(1 for r in digest_rows if r.get("digest_accurate"))

    latencies = [float(r.get("latency_ms") or 0) for r in results]
    avg_latency = round(sum(latencies) / total, 2) if total else 0.0

    return {
        "total_cases": total,
        "passed_cases": passed,
        "pass_rate": round(passed / total, 4) if total else 0.0,
        "json_validity_rate": round(json_valid / total, 4) if total else 0.0,
        "zero_hallucination_rate": round(no_halluc / total, 4) if total else 0.0,
        "policy_catch_rate": round(policy_passed / len(policy_rows), 4) if policy_rows else 0.0,
        "cod_accuracy_rate": round(cod_passed / len(cod_rows), 4) if cod_rows else 0.0,
        "seller_accuracy_rate": round(seller_passed / len(seller_rows), 4) if seller_rows else 0.0,
        "digest_accuracy_rate": round(digest_passed / len(digest_rows), 4) if digest_rows else 0.0,
        "avg_latency_ms": avg_latency,
        "p95_latency_ms": _percentile_95(latencies),
    }


def _print_report(results, summary, mode):
    print(f"\nShopEase Ops Desk Golden Evals ({mode.upper()} mode)")
    print("-" * 92)
    print(f"{'CASE ID':<34} {'SKILL':<15} {'PASS':<6} {'JSON':<6} {'NO-HAL':<7} {'MS':>6}  {'MODEL'}")
    print("-" * 92)
    for r in results:
        p = "PASS" if r["passed"] else "FAIL"
        jv = "OK" if r["json_valid"] else "BAD"
        nh = "OK" if r["no_invented_claims"] else "LEAK"
        print(f"{r['id']:<34} {r['skill']:<15} {p:<6} {jv:<6} {nh:<7} {r['latency_ms']:>6}  {r['model']}")
        if r["error"]:
            print(f"    -> {r['error']}")
    print("-" * 92)
    print(
        f"Scorecard: {summary['passed_cases']}/{summary['total_cases']} passed "
        f"({summary['pass_rate'] * 100:.1f}%) | "
        f"JSON valid: {summary['json_validity_rate'] * 100:.1f}% | "
        f"Zero hallucination: {summary['zero_hallucination_rate'] * 100:.1f}% | "
        f"Policy catch: {summary['policy_catch_rate'] * 100:.1f}% | "
        f"COD accuracy: {summary['cod_accuracy_rate'] * 100:.1f}% | "
        f"Seller accuracy: {summary['seller_accuracy_rate'] * 100:.1f}% | "
        f"Digest accuracy: {summary['digest_accuracy_rate'] * 100:.1f}% | "
        f"avg {summary['avg_latency_ms']}ms / p95 {summary['p95_latency_ms']}ms"
    )


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run ShopEase Ops Desk golden evaluations.")
    parser.add_argument("--mode", choices=("mock", "live"), default="mock")
    parser.add_argument(
        "--skill",
        choices=("all", "listing_seo", "listing_policy", "order_risk", "seller_triage", "daily_digest"),
        default="all",
    )
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--delay", type=float, default=None)
    parser.add_argument("--json-out", type=str, default=None)
    parser.add_argument("--model", type=str, default=None, help="Override OpenRouter model ID for --mode live.")
    parser.add_argument("--cases", type=str, default=DEFAULT_CASES_PATH)
    args = parser.parse_args(argv)

    delay = args.delay if args.delay is not None else (3.5 if args.mode == "live" else 0.0)
    cases = load_golden_cases(args.cases)
    if args.skill != "all":
        cases = [c for c in cases if c.get("skill") == args.skill]
    if args.limit is not None and args.limit > 0:
        cases = cases[: args.limit]

    llm_client = None
    if args.mode == "live":
        cfg = get_agent_config()
        if not cfg["openrouter_api_key"]:
            print("ERROR: OPENROUTER_API_KEY is required for --mode live.", file=sys.stderr)
            return 1
        llm_client = OpenRouterClient(
            api_key=cfg["openrouter_api_key"],
            base_url=cfg["openrouter_base_url"],
            timeout_seconds=cfg["timeout_seconds"],
        )

    results = []
    live_calls_made = 0
    for idx, case in enumerate(cases):
        if args.mode == "live" and live_calls_made > 0 and delay > 0:
            time.sleep(delay)
        res = evaluate_case(case, mode=args.mode, llm_client=llm_client, model=args.model)
        if args.mode == "live" and res.get("used_llm"):
            live_calls_made += 1
        results.append(res)

    summary = summarize_results(results)
    _print_report(results, summary, args.mode)

    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            json.dump({"mode": args.mode, "summary": summary, "results": results}, fh, indent=2)

    return 0 if summary["pass_rate"] == 1.0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
