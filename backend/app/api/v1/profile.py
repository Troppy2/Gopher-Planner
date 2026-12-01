
from flask import Blueprint, current_app, jsonify, request
from sqlalchemy.exc import SQLAlchemyError

from app.extensions import db
from app.models import Plan, User
from app.repositories.locks import lock_user
from app.core.auth import check_request_origin, read_session
from app.services.options import profile_choices

profile_bp = Blueprint("profile", __name__, url_prefix="/api/v1")


def serialize_profile(user: User) -> dict:
    return {
        "name": user.name or "",
        "major": user.major or "",
        "standing": user.standing or "",
        "careerGoals": user.career_goals or "",
        "creditLoad": user.credit_load,
        "graduationTarget": user.graduation_target or "",
        "onboarded": user.onboarded,
    }


PROFILE_FIELDS = {
    "name": "name",
    "major": "major",
    "standing": "standing",
    "careerGoals": "career_goals",
    "creditLoad": "credit_load",
    "graduationTarget": "graduation_target",
    "onboarded": "onboarded",
}


def validate_profile_field(field: str, value: object) -> str | None:
    if field in {
        "name", "major", "standing", "careerGoals", "graduationTarget"
    }:
        if not isinstance(value, str):
            return f"{field} must be a string"

        if field == "name" and not value.strip():
            return "name must not be blank"

        max_lengths = {
            "name": 255,
            "major": 255,
            "standing": 50,
            "careerGoals": 10000,
            "graduationTarget": 50,
        }

        if len(value) > max_lengths[field]:
            return f"{field} must be at most {max_lengths[field]} characters"

    elif field == "creditLoad":
        if isinstance(value, bool) or not isinstance(value, int):
            return "creditLoad must be an integer"

        if not 1 <= value <= 30:
            return "creditLoad must be between 1 and 30"

    elif field == "onboarded":
        if not isinstance(value, bool):
            return "onboarded must be a boolean"

    return None


def validate_profile_choices(body: dict, user: User) -> str | None:
    """Reject list-backed fields whose new value is not one of the current options.

    Only changed, non-empty values are checked. An unchanged value is always accepted, so a
    saved graduation target that has since passed, or a major whose program file was
    retired, does not block saving the rest of the profile. An empty string clears the field.
    """
    changed = {
        field: body[field]
        for field in ("major", "standing", "graduationTarget")
        if field in body
        and body[field] != ""
        and body[field] != (getattr(user, PROFILE_FIELDS[field]) or "")
    }
    if not changed:
        return None

    choices = profile_choices()
    for field, value in changed.items():
        if value not in choices[field]:
            return f"{field} must be one of the options from GET /api/v1/options"

    return None


@profile_bp.get("/profile")
def get_profile():
    try:
        user_session = read_session()

        if user_session is None:
            return jsonify({"error": "Not signed in"}), 401

        return jsonify(serialize_profile(user_session.user)), 200

    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Failed to load user profile")
        return jsonify({"error": "Profile service unavailable"}), 503


@profile_bp.put("/profile")
def update_profile():
    origin_error = check_request_origin()
    if origin_error is not None:
        return origin_error

    try:
        user_session = read_session()

        if user_session is None:
            return jsonify({"error": "Not signed in"}), 401

        body = request.get_json(silent=True)

        if not isinstance(body, dict):
            return jsonify({"error": "Expected a JSON body"}), 400

        unknown_fields = set(body) - set(PROFILE_FIELDS)

        if unknown_fields:
            return jsonify({
                "error": "Unknown profile fields",
                "fields": sorted(unknown_fields),
            }), 400

        for field, value in body.items():
            error = validate_profile_field(field, value)
            if error:
                return jsonify({"error": error}), 400

        user = lock_user(user_session.user.id)

        choice_error = validate_profile_choices(body, user)
        if choice_error:
            db.session.rollback()
            return jsonify({"error": choice_error}), 400

        if "major" in body and body["major"] != user.major:
            plan = db.session.scalar(db.select(Plan).where(Plan.user_id == user.id))
            if plan is not None:
                # Catalog-year confirmation belongs to the selected degree program.
                plan.catalog_term = None

        for field, value in body.items():
            setattr(user, PROFILE_FIELDS[field], value)

        db.session.commit()

        return jsonify(serialize_profile(user)), 200

    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Failed to update user profile")
        return jsonify({"error": "Profile service unavailable"}), 503
