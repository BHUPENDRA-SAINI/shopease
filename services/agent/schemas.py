"""Pure-Python strict JSON schema validation (zero external dependencies)."""

import json
import re

VALID_SKILLS = ("listing_seo", "listing_policy", "seller_triage", "order_risk", "daily_digest", "unknown")
IMPLEMENTED_SKILLS = ("listing_seo", "listing_policy", "order_risk", "seller_triage", "daily_digest")
VALID_POLICY_STATUS = ("pass", "warn", "block")
VALID_RECOMMENDED_ACTIONS = ("approve_live", "request_edit", "hold")
VALID_ORDER_RISK_ACTIONS = ("approve_dispatch", "hold_and_verify")
VALID_SELLER_TRIAGE_ACTIONS = ("approve_seller", "hold_for_review", "suspend_seller")
VALID_RISK_LEVELS = ("low", "medium", "high")
VALID_DECISION_ACTIONS = ("approve", "edit_and_approve", "reject")
ALLOWLISTED_PRODUCT_COPY_KEYS = frozenset({"name", "description", "tags"})

_CODE_FENCE_RE = re.compile(r"^\s*```(?:json)?\s*\n?(.*?)\n?\s*```\s*$", re.DOTALL | re.IGNORECASE)


class SchemaValidationError(ValueError):
    """Raised when LLM output or API input fails strict schema validation."""


def extract_strict_json(raw_text):
    """Parse a JSON object from LLM text, rejecting non-JSON and non-object roots."""
    if isinstance(raw_text, dict):
        return raw_text
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise SchemaValidationError("LLM returned empty response.")
    candidate = raw_text.strip()
    fenced = _CODE_FENCE_RE.match(candidate)
    if fenced:
        candidate = fenced.group(1).strip()
    try:
        parsed = json.loads(candidate)
    except (TypeError, ValueError) as exc:
        raise SchemaValidationError(f"Invalid JSON from LLM: {exc}") from exc
    if not isinstance(parsed, dict):
        raise SchemaValidationError("JSON root must be an object.")
    return parsed


def _require_exact_keys(data, required_keys, label):
    if not isinstance(data, dict):
        raise SchemaValidationError(f"{label} must be a JSON object.")
    actual = set(data.keys())
    expected = set(required_keys)
    extra = sorted(actual - expected)
    missing = sorted(expected - actual)
    if extra:
        raise SchemaValidationError(f"{label} contains unexpected keys: {', '.join(extra)}")
    if missing:
        raise SchemaValidationError(f"{label} missing required keys: {', '.join(missing)}")


def _require_str(value, field_name, min_len=0, max_len=2000):
    if not isinstance(value, str):
        raise SchemaValidationError(f"{field_name} must be a string.")
    cleaned = value.strip()
    if len(cleaned) < min_len:
        raise SchemaValidationError(f"{field_name} must be at least {min_len} characters.")
    if len(cleaned) > max_len:
        raise SchemaValidationError(f"{field_name} exceeds max length {max_len}.")
    return cleaned


def _require_confidence(value, field_name="confidence"):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SchemaValidationError(f"{field_name} must be a number between 0 and 1.")
    num = float(value)
    if num != num or num < 0.0 or num > 1.0:
        raise SchemaValidationError(f"{field_name} must be between 0.0 and 1.0.")
    return round(num, 4)


def _require_str_list(value, field_name, min_items=0, max_items=15, item_max_len=120):
    if not isinstance(value, list):
        raise SchemaValidationError(f"{field_name} must be a list.")
    if len(value) < min_items:
        raise SchemaValidationError(f"{field_name} must contain at least {min_items} items.")
    if len(value) > max_items:
        raise SchemaValidationError(f"{field_name} exceeds max {max_items} items.")
    result = []
    seen = set()
    for idx, item in enumerate(value):
        cleaned = _require_str(item, f"{field_name}[{idx}]", min_len=1, max_len=item_max_len)
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            result.append(cleaned)
    return result


def validate_router_output(data):
    """Strictly validate HERO router JSON output."""
    _require_exact_keys(data, ("skill", "confidence", "escalate", "reason"), "router_output")
    skill = _require_str(data["skill"], "skill", min_len=1, max_len=40)
    if skill not in VALID_SKILLS:
        raise SchemaValidationError(f"Unsupported skill: {skill}")
    confidence = _require_confidence(data["confidence"])
    if not isinstance(data["escalate"], bool):
        raise SchemaValidationError("escalate must be a boolean.")
    reason = _require_str(data["reason"], "reason", min_len=1, max_len=400)
    return {
        "skill": skill,
        "confidence": confidence,
        "escalate": data["escalate"],
        "reason": reason,
    }


def validate_listing_seo_output(data):
    """Strictly validate listing_seo draft JSON output (rejects extra keys)."""
    _require_exact_keys(
        data,
        ("seo_title", "seo_description", "seo_tags", "seo_summary", "confidence", "risk_flags", "notes"),
        "listing_seo_output",
    )
    return {
        "seo_title": _require_str(data["seo_title"], "seo_title", min_len=3, max_len=140),
        "seo_description": _require_str(data["seo_description"], "seo_description", min_len=10, max_len=1200),
        "seo_tags": _require_str_list(data["seo_tags"], "seo_tags", min_items=1, max_items=12, item_max_len=40),
        "seo_summary": _require_str(data["seo_summary"], "seo_summary", min_len=0, max_len=300),
        "confidence": _require_confidence(data["confidence"]),
        "risk_flags": _require_str_list(data["risk_flags"], "risk_flags", min_items=0, max_items=15, item_max_len=120),
        "notes": _require_str(data["notes"], "notes", min_len=0, max_len=500),
    }


def validate_listing_policy_output(data):
    """Strictly validate listing_policy review JSON output (rejects extra keys)."""
    _require_exact_keys(
        data,
        (
            "policy_status",
            "risk_level",
            "recommended_action",
            "violations",
            "suggested_title",
            "suggested_description",
            "confidence",
            "notes",
        ),
        "listing_policy_output",
    )
    policy_status = _require_str(data["policy_status"], "policy_status", min_len=1, max_len=20)
    if policy_status not in VALID_POLICY_STATUS:
        raise SchemaValidationError(f"Invalid policy_status: {policy_status}")
    risk_level = _require_str(data["risk_level"], "risk_level", min_len=1, max_len=20)
    if risk_level not in VALID_RISK_LEVELS:
        raise SchemaValidationError(f"Invalid risk_level: {risk_level}")
    recommended_action = _require_str(data["recommended_action"], "recommended_action", min_len=1, max_len=20)
    if recommended_action not in VALID_RECOMMENDED_ACTIONS:
        raise SchemaValidationError(f"Invalid recommended_action: {recommended_action}")

    raw_violations = data["violations"]
    if not isinstance(raw_violations, list) or len(raw_violations) > 20:
        raise SchemaValidationError("violations must be a list of at most 20 objects.")
    violations = []
    for idx, v in enumerate(raw_violations):
        _require_exact_keys(v, ("code", "severity", "evidence", "recommendation"), f"violations[{idx}]")
        sev = _require_str(v["severity"], f"violations[{idx}].severity", min_len=1, max_len=20)
        if sev not in VALID_RISK_LEVELS:
            raise SchemaValidationError(f"Invalid violation severity: {sev}")
        violations.append(
            {
                "code": _require_str(v["code"], f"violations[{idx}].code", min_len=1, max_len=60),
                "severity": sev,
                "evidence": _require_str(v["evidence"], f"violations[{idx}].evidence", min_len=0, max_len=240),
                "recommendation": _require_str(
                    v["recommendation"], f"violations[{idx}].recommendation", min_len=0, max_len=240
                ),
            }
        )

    return {
        "policy_status": policy_status,
        "risk_level": risk_level,
        "recommended_action": recommended_action,
        "violations": violations,
        "suggested_title": _require_str(data["suggested_title"], "suggested_title", min_len=0, max_len=140),
        "suggested_description": _require_str(
            data["suggested_description"], "suggested_description", min_len=0, max_len=1200
        ),
        "confidence": _require_confidence(data["confidence"]),
        "notes": _require_str(data["notes"], "notes", min_len=0, max_len=500),
    }


def validate_order_risk_output(data):
    """Strictly validate order_risk COD triage JSON output (rejects extra keys)."""
    _require_exact_keys(
        data,
        ("risk_level", "recommended_action", "risk_score", "reasons", "confidence", "notes"),
        "order_risk_output",
    )
    risk_level = _require_str(data["risk_level"], "risk_level", min_len=1, max_len=20)
    if risk_level not in VALID_RISK_LEVELS:
        raise SchemaValidationError(f"Invalid risk_level: {risk_level}")
    recommended_action = _require_str(data["recommended_action"], "recommended_action", min_len=1, max_len=30)
    if recommended_action not in VALID_ORDER_RISK_ACTIONS:
        raise SchemaValidationError(f"Invalid recommended_action: {recommended_action}")

    raw_score = data["risk_score"]
    if isinstance(raw_score, bool) or not isinstance(raw_score, (int, float)):
        raise SchemaValidationError("risk_score must be a number between 0 and 100.")
    score_val = float(raw_score)
    if score_val != score_val or score_val < 0.0 or score_val > 100.0:
        raise SchemaValidationError("risk_score must be between 0 and 100.")

    reasons = _require_str_list(data["reasons"], "reasons", min_items=1, max_items=8, item_max_len=180)
    return {
        "risk_level": risk_level,
        "recommended_action": recommended_action,
        "risk_score": int(round(score_val)),
        "reasons": reasons,
        "confidence": _require_confidence(data["confidence"]),
        "notes": _require_str(data["notes"], "notes", min_len=0, max_len=400),
    }


def validate_seller_triage_output(data):
    """Strictly validate seller_triage JSON output (rejects extra keys)."""
    _require_exact_keys(
        data,
        ("risk_level", "recommended_action", "risk_score", "reasons", "compliance_flags", "confidence", "notes"),
        "seller_triage_output",
    )
    risk_level = _require_str(data["risk_level"], "risk_level", min_len=1, max_len=20)
    if risk_level not in VALID_RISK_LEVELS:
        raise SchemaValidationError(f"Invalid risk_level: {risk_level}")
    recommended_action = _require_str(data["recommended_action"], "recommended_action", min_len=1, max_len=30)
    if recommended_action not in VALID_SELLER_TRIAGE_ACTIONS:
        raise SchemaValidationError(f"Invalid recommended_action: {recommended_action}")

    raw_score = data["risk_score"]
    if isinstance(raw_score, bool) or not isinstance(raw_score, (int, float)):
        raise SchemaValidationError("risk_score must be a number between 0 and 100.")
    score_val = float(raw_score)
    if score_val != score_val or score_val < 0.0 or score_val > 100.0:
        raise SchemaValidationError("risk_score must be between 0 and 100.")

    reasons = _require_str_list(data["reasons"], "reasons", min_items=1, max_items=8, item_max_len=180)
    compliance_flags = _require_str_list(
        data["compliance_flags"], "compliance_flags", min_items=0, max_items=10, item_max_len=80
    )
    return {
        "risk_level": risk_level,
        "recommended_action": recommended_action,
        "risk_score": int(round(score_val)),
        "reasons": reasons,
        "compliance_flags": compliance_flags,
        "confidence": _require_confidence(data["confidence"]),
        "notes": _require_str(data["notes"], "notes", min_len=0, max_len=400),
    }


def validate_daily_digest_output(data):
    """Strictly validate daily_digest JSON output (exact 7 keys, zero extra keys)."""
    _require_exact_keys(
        data,
        (
            "headline",
            "executive_summary",
            "top_priorities",
            "risk_alerts",
            "recommended_actions",
            "confidence",
            "notes",
        ),
        "daily_digest_output",
    )
    return {
        "headline": _require_str(data["headline"], "headline", min_len=5, max_len=160),
        "executive_summary": _require_str(data["executive_summary"], "executive_summary", min_len=15, max_len=800),
        "top_priorities": _require_str_list(data["top_priorities"], "top_priorities", min_items=1, max_items=5, item_max_len=180),
        "risk_alerts": _require_str_list(data["risk_alerts"], "risk_alerts", min_items=0, max_items=5, item_max_len=180),
        "recommended_actions": _require_str_list(
            data["recommended_actions"], "recommended_actions", min_items=1, max_items=5, item_max_len=180
        ),
        "confidence": _require_confidence(data["confidence"]),
        "notes": _require_str(data["notes"], "notes", min_len=0, max_len=400),
    }


def validate_decision_input(data):
    """Strictly validate admin decision request body and reject forbidden product fields."""
    if not isinstance(data, dict):
        raise SchemaValidationError("Request body must be a JSON object.")
    allowed_top = {"action", "review_note", "edits", "seller_action"}
    extra_top = sorted(set(data.keys()) - allowed_top)
    if extra_top:
        raise SchemaValidationError(f"Unexpected decision fields: {', '.join(extra_top)}")

    action = _require_str(data.get("action"), "action", min_len=1, max_len=30)
    if action not in VALID_DECISION_ACTIONS:
        raise SchemaValidationError(f"action must be one of: {', '.join(VALID_DECISION_ACTIONS)}")

    raw_note = data.get("review_note", "")
    review_note = _require_str(raw_note if raw_note is not None else "", "review_note", min_len=0, max_len=500)

    seller_action = None
    if "seller_action" in data and data["seller_action"] is not None:
        seller_action = _require_str(data["seller_action"], "seller_action", min_len=1, max_len=30)
        if seller_action not in VALID_SELLER_TRIAGE_ACTIONS:
            raise SchemaValidationError(
                f"seller_action must be one of: {', '.join(VALID_SELLER_TRIAGE_ACTIONS)}"
            )

    edits = None
    if "edits" in data and data["edits"] is not None:
        raw_edits = data["edits"]
        if not isinstance(raw_edits, dict):
            raise SchemaValidationError("edits must be an object.")
        extra_edits = sorted(set(raw_edits.keys()) - ALLOWLISTED_PRODUCT_COPY_KEYS)
        if extra_edits:
            raise SchemaValidationError(
                f"Only copy fields ({', '.join(sorted(ALLOWLISTED_PRODUCT_COPY_KEYS))}) may be edited; rejected: {', '.join(extra_edits)}"
            )
        edits = {}
        if "name" in raw_edits and raw_edits["name"] is not None:
            edits["name"] = _require_str(raw_edits["name"], "edits.name", min_len=2, max_len=140)
        if "description" in raw_edits and raw_edits["description"] is not None:
            edits["description"] = _require_str(raw_edits["description"], "edits.description", min_len=5, max_len=1200)
        if "tags" in raw_edits and raw_edits["tags"] is not None:
            if isinstance(raw_edits["tags"], list):
                tag_list = _require_str_list(raw_edits["tags"], "edits.tags", min_items=0, max_items=12, item_max_len=40)
                edits["tags"] = ",".join(tag_list)
            else:
                edits["tags"] = _require_str(raw_edits["tags"], "edits.tags", min_len=0, max_len=300)

    return {"action": action, "review_note": review_note, "edits": edits, "seller_action": seller_action}
