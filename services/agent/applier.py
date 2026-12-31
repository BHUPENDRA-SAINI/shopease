"""Allowlisted product-copy patch applier (admin decision gate ONLY)."""

from services.agent.sanitizer import sanitize_output_text
from services.agent.schemas import VALID_SELLER_TRIAGE_ACTIONS

# Strictly mapped to EXISTING columns in ShopEase's `products` table.
# Never allow price, mrp, discount, stock, seller_id, status, badge, or deletion.
ALLOWLISTED_PRODUCT_COLUMNS = ("name", "description", "tags")

_COLUMN_MAX_LEN = {
    "name": 140,
    "description": 1200,
    "tags": 300,
}


def apply_approved_product_patch(db, product_id, proposed_patch, edits=None):
    """Apply allowlisted copy updates to `products` inside caller's transaction.

    Raises ValueError on forbidden fields or invalid values, LookupError if product missing.
    Does NOT commit; caller owns the transaction alongside atomic_decide_task.
    """
    if not isinstance(proposed_patch, dict):
        raise ValueError("Invalid proposed patch.")

    merged = {}
    for key, val in proposed_patch.items():
        if key not in ALLOWLISTED_PRODUCT_COLUMNS:
            raise ValueError(f"Refusing to apply non-allowlisted column: {key}")
        if isinstance(val, str):
            merged[key] = val

    if edits is not None:
        if not isinstance(edits, dict):
            raise ValueError("edits must be a dict.")
        for key, val in edits.items():
            if key not in ALLOWLISTED_PRODUCT_COLUMNS:
                raise ValueError(f"Refusing to edit non-allowlisted column: {key}")
            if val is not None:
                merged[key] = val

    if not merged:
        return {}

    existing = db.execute(
        "SELECT id, name, description, tags FROM products WHERE id = ?",
        (product_id,),
    ).fetchone()
    if not existing:
        raise LookupError(f"Product {product_id} not found.")

    sanitized = {}
    for col, raw_val in merged.items():
        cleaned = sanitize_output_text(raw_val, max_len=_COLUMN_MAX_LEN[col])
        if col == "name" and len(cleaned) < 2:
            raise ValueError("Product name must be at least 2 characters.")
        if col == "description" and len(cleaned) < 5:
            raise ValueError("Product description must be at least 5 characters.")
        sanitized[col] = cleaned

    # Build parameterized UPDATE strictly from allowlisted column constants.
    set_clauses = []
    params = []
    for col in ALLOWLISTED_PRODUCT_COLUMNS:
        if col in sanitized:
            set_clauses.append(f"{col} = ?")
            params.append(sanitized[col])

    if not set_clauses:
        return {}

    params.append(product_id)
    db.execute(
        f"UPDATE products SET {', '.join(set_clauses)} WHERE id = ?",
        params,
    )
    return sanitized


def apply_approved_seller_decision(db, profile_id, seller_action):
    """Apply an admin-approved seller_triage decision inside caller's transaction.

    Raises ValueError on invalid action or missing seller profile.
    Does NOT commit; caller owns the transaction alongside atomic_decide_task.
    """
    if seller_action not in VALID_SELLER_TRIAGE_ACTIONS:
        raise ValueError(
            f"Invalid seller_action '{seller_action}'; must be one of: {', '.join(VALID_SELLER_TRIAGE_ACTIONS)}"
        )

    profile = db.execute(
        "SELECT id, user_id, status FROM seller_profiles WHERE id = ?",
        (profile_id,),
    ).fetchone()
    if not profile:
        raise ValueError(f"Seller profile {profile_id} not found.")

    if seller_action == "approve_seller":
        new_status = "approved"
        db.execute(
            "UPDATE seller_profiles SET status = 'approved', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
            (profile_id,),
        )
        # Upgrade only 'customer' accounts; never downgrade 'admin'
        db.execute(
            "UPDATE users SET role = 'seller' WHERE id = ? AND role = 'customer'",
            (profile["user_id"],),
        )
    elif seller_action == "hold_for_review":
        new_status = "pending"
        db.execute(
            "UPDATE seller_profiles SET status = 'pending', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
            (profile_id,),
        )
    else:  # suspend_seller
        new_status = "suspended"
        db.execute(
            "UPDATE seller_profiles SET status = 'suspended', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
            (profile_id,),
        )

    return {
        "seller_profile_id": int(profile_id),
        "seller_action": seller_action,
        "new_status": new_status,
    }
