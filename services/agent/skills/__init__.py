"""Registry of Ops Desk AI Agent skills."""

from services.agent.skills.daily_digest import DailyDigestSkill
from services.agent.skills.listing_policy import ListingPolicySkill
from services.agent.skills.listing_seo import ListingSEOSkill
from services.agent.skills.order_risk import OrderRiskSkill
from services.agent.skills.seller_triage import SellerTriageSkill

SKILL_REGISTRY = {
    "listing_seo": ListingSEOSkill(),
    "listing_policy": ListingPolicySkill(),
    "seller_triage": SellerTriageSkill(),
    "order_risk": OrderRiskSkill(),
    "daily_digest": DailyDigestSkill(),
}


def get_skill(name):
    return SKILL_REGISTRY.get(name)
