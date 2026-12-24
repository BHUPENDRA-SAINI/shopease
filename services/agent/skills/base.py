"""Base interface for ShopEase Ops Desk AI Agent skills."""


class AgentSkill:
    """Base contract for Phase 1+ agent skills."""

    name = ""
    description = ""
    implemented = False
    default_tier = "draft"  # "draft" or "reasoning"

    def build_messages(self, context, wrapped_untrusted, nonce):
        raise NotImplementedError

    def validate_output(self, data):
        raise NotImplementedError

    def build_proposed_patch(self, output, current_product):
        return {}

    def extract_flags(self, output):
        return []

    def compute_risk_level(self, output, extra_flags=None):
        return "medium" if extra_flags else "low"
