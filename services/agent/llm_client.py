"""Minimal OpenRouter HTTP client reusing `requests` (zero new dependencies)."""

import os
import time
import requests

# Conservative USD per 1M token estimates (used when OpenRouter omits `usage.cost`).
_MODEL_PRICING_PER_1M = {
    "google/gemini-2.0-flash-lite-001": (0.075, 0.30),
    "google/gemini-2.0-flash-001": (0.10, 0.40),
    "anthropic/claude-3.5-sonnet": (3.00, 15.00),
}
_DEFAULT_PRICING_PER_1M = (0.50, 1.50)


class LLMClientError(Exception):
    """Base error raised by the OpenRouter client."""

    status_code = "error"

    def __init__(self, message="", latency_ms=0):
        super().__init__(message)
        self.latency_ms = max(0, int(latency_ms or 0))


class LLMConfigError(LLMClientError):
    status_code = "missing_key"


class LLMTimeoutError(LLMClientError):
    status_code = "timeout"


class LLMRateLimitError(LLMClientError):
    status_code = "rate_limited"


class LLMBadResponseError(LLMClientError):
    status_code = "bad_json"


def _extract_error_message(response):
    """Safely extract and sanitize OpenRouter error.message (max 180 chars, no newlines)."""
    try:
        err_body = response.json()
    except (ValueError, TypeError, AttributeError):
        return ""
    if not isinstance(err_body, dict):
        return ""
    err_obj = err_body.get("error")
    raw_msg = err_obj.get("message") if isinstance(err_obj, dict) else None
    if not isinstance(raw_msg, str):
        return ""
    return " ".join(raw_msg.split())[:180]


def estimate_cost_usd(model, prompt_tokens, completion_tokens, reported_cost=None):
    if isinstance(reported_cost, (int, float)) and not isinstance(reported_cost, bool) and reported_cost >= 0:
        return round(float(reported_cost), 6)
    in_rate, out_rate = _MODEL_PRICING_PER_1M.get(model, _DEFAULT_PRICING_PER_1M)
    cost = (max(0, int(prompt_tokens or 0)) * in_rate + max(0, int(completion_tokens or 0)) * out_rate) / 1_000_000.0
    return round(cost, 6)


class OpenRouterClient:
    """Thin chat-completions wrapper for OpenRouter."""

    def __init__(self, api_key, base_url="https://openrouter.ai/api/v1", timeout_seconds=20.0):
        self.api_key = (api_key or "").strip()
        self.base_url = (base_url or "https://openrouter.ai/api/v1").rstrip("/")
        self.timeout_seconds = float(timeout_seconds or 20.0)

    def chat_json(self, model, messages, max_tokens=700, temperature=0.1):
        """Send a chat completion request expecting a JSON object response.

        Returns dict: {content, model, prompt_tokens, completion_tokens, estimated_cost_usd, latency_ms}.
        """
        if not self.api_key:
            raise LLMConfigError("OPENROUTER_API_KEY is not configured.")

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "X-Title": "ShopEase Ops Desk",
        }
        payload = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "response_format": {"type": "json_object"},
        }
        reasoning_effort = (os.environ.get("AGENT_REASONING_EFFORT") or "").strip().lower()
        if reasoning_effort in ("off", "false", "disabled"):
            payload["reasoning"] = {"enabled": False}
        elif reasoning_effort in ("none", "minimal", "low", "medium", "high"):
            payload["reasoning"] = {"effort": reasoning_effort}

        started = time.monotonic()
        try:
            response = requests.post(url, headers=headers, json=payload, timeout=self.timeout_seconds)
        except requests.Timeout as exc:
            latency_ms = int(round((time.monotonic() - started) * 1000))
            raise LLMTimeoutError(
                f"OpenRouter request timed out after {self.timeout_seconds}s",
                latency_ms=latency_ms,
            ) from exc
        except requests.RequestException as exc:
            latency_ms = int(round((time.monotonic() - started) * 1000))
            raise LLMBadResponseError(
                f"OpenRouter network error: {type(exc).__name__}",
                latency_ms=latency_ms,
            ) from exc
        latency_ms = int(round((time.monotonic() - started) * 1000))

        if response.status_code == 429:
            raise LLMRateLimitError("OpenRouter rate limit exceeded (HTTP 429).", latency_ms=latency_ms)
        if response.status_code >= 500:
            err_msg = _extract_error_message(response)
            suffix = f": {err_msg}" if err_msg else "."
            raise LLMBadResponseError(
                f"OpenRouter upstream error (HTTP {response.status_code}){suffix}",
                latency_ms=latency_ms,
            )
        if response.status_code >= 400:
            err_msg = _extract_error_message(response)
            suffix = f": {err_msg}" if err_msg else "."
            raise LLMBadResponseError(
                f"OpenRouter rejected request (HTTP {response.status_code}){suffix}",
                latency_ms=latency_ms,
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise LLMBadResponseError("OpenRouter returned non-JSON HTTP body.", latency_ms=latency_ms) from exc

        choices = data.get("choices") if isinstance(data, dict) else None
        if not isinstance(choices, list) or not choices:
            raise LLMBadResponseError("OpenRouter response missing choices.", latency_ms=latency_ms)

        message = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
        if not isinstance(content, str) or not content.strip():
            finish_reason = choices[0].get("finish_reason") if isinstance(choices[0], dict) else None
            msg_keys = list(message.keys()) if isinstance(message, dict) else []
            comp_details = usage.get("completion_tokens_details") if isinstance(usage.get("completion_tokens_details"), dict) else {}
            out_details = usage.get("output_tokens_details") if isinstance(usage.get("output_tokens_details"), dict) else {}
            reasoning_tokens = (
                usage.get("reasoning_tokens")
                if usage.get("reasoning_tokens") is not None
                else comp_details.get("reasoning_tokens", out_details.get("reasoning_tokens"))
            )
            detail = (
                f"OpenRouter response missing message content "
                f"(finish_reason={finish_reason!r}, message_keys={msg_keys}, reasoning_tokens={reasoning_tokens!r})."
            )
            raise LLMBadResponseError(detail, latency_ms=latency_ms)

        prompt_tokens = int(usage.get("prompt_tokens") or 0)
        completion_tokens = int(usage.get("completion_tokens") or 0)
        reported_cost = usage.get("cost")
        cost_usd = estimate_cost_usd(model, prompt_tokens, completion_tokens, reported_cost=reported_cost)

        return {
            "content": content,
            "model": data.get("model") or model,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "estimated_cost_usd": cost_usd,
            "latency_ms": latency_ms,
        }
