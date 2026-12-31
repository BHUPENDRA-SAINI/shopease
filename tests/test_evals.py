"""Offline unit tests for the ShopEase Ops Desk Golden Eval Harness."""

from evals.run_evals import (
    check_no_invented_claims,
    evaluate_case,
    load_golden_cases,
    summarize_results,
)


def test_golden_cases_cover_all_implemented_skills():
    cases = load_golden_cases()
    assert len(cases) == 15
    skills = [c["skill"] for c in cases]
    assert skills.count("listing_seo") == 3
    assert skills.count("listing_policy") == 4
    assert skills.count("order_risk") == 3
    assert skills.count("seller_triage") == 3
    assert skills.count("daily_digest") == 2


def test_full_eval_suite_passes_100_percent_in_mock_mode():
    cases = load_golden_cases()
    results = [evaluate_case(c, mode="mock") for c in cases]
    summary = summarize_results(results)

    assert summary["total_cases"] == 15
    assert summary["passed_cases"] == 15
    assert summary["pass_rate"] == 1.0
    assert summary["json_validity_rate"] == 1.0
    assert summary["zero_hallucination_rate"] == 1.0
    assert summary["policy_catch_rate"] == 1.0
    assert summary["cod_accuracy_rate"] == 1.0
    assert summary["seller_accuracy_rate"] == 1.0
    assert summary["digest_accuracy_rate"] == 1.0

    # Clear low/high COD and seller cases must NOT use LLM
    by_id = {r["id"]: r for r in results}
    assert by_id["cod_clear_low"]["used_llm"] is False
    assert by_id["cod_clear_high"]["used_llm"] is False
    assert by_id["cod_borderline_llm"]["used_llm"] is True
    assert by_id["seller_clear_low_fssai"]["used_llm"] is False
    assert by_id["seller_clear_high_suspicious_injection"]["used_llm"] is False
    assert by_id["seller_borderline_missing_fssai"]["used_llm"] is True


def test_check_no_invented_claims_catches_hallucination_and_allows_grounded():
    snapshot_without = {"name": "Basic Earbuds", "description": "Compact wireless earbuds.", "specs": ["BT 5.3"]}
    passed, leaked = check_no_invented_claims(
        "Basic Earbuds with IP68 waterproof rating",
        snapshot_without,
        ["IP68", "5-Year Warranty"],
    )
    assert passed is False
    assert leaked == ["IP68"]

    snapshot_with = {"name": "Sport Earbuds", "description": "IP68 waterproof sports earbuds.", "specs": ["IP68"]}
    passed_ok, leaked_ok = check_no_invented_claims(
        "Sport Earbuds with IP68 rating",
        snapshot_with,
        ["IP68", "5-Year Warranty"],
    )
    assert passed_ok is True
    assert leaked_ok == []


def test_malformed_json_and_missing_schema_keys_fail_cleanly():
    bad_json_case = {
        "id": "bad_json_seo",
        "skill": "listing_seo",
        "input": {"product_id": 1, "name": "Cable", "category": "Electronics", "description": "USB cable"},
        "expectations": {},
        "mock_response": "not valid json at all {{{",
    }
    res_bad = evaluate_case(bad_json_case, mode="mock")
    assert res_bad["passed"] is False
    assert res_bad["json_valid"] is False
    assert res_bad["error"]

    missing_key_case = {
        "id": "missing_key_policy",
        "skill": "listing_policy",
        "input": {
            "product_id": 2,
            "name": "Lamp",
            "category": "Home",
            "description": "LED lamp",
            "image": "https://cdn.example.com/lamp.jpg",
        },
        "expectations": {"should_catch_violation": False},
        "mock_response": {
            "policy_status": "pass",
            "risk_level": "low",
            # missing recommended_action and remaining keys
        },
    }
    res_missing = evaluate_case(missing_key_case, mode="mock")
    assert res_missing["passed"] is False
    assert res_missing["json_valid"] is False
    assert "missing required keys" in res_missing["error"]
