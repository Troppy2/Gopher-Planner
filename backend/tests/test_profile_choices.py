"""PUT /profile accepts list-backed fields only from GET /options (issue #9)."""
from datetime import date

import pytest


@pytest.fixture
def signed_in(client, make_user, login_as, program_files, monkeypatch):
    from app.services import options

    monkeypatch.setattr(options, "today", lambda: date(2026, 11, 7))
    user = make_user()
    login_as(user)
    return user


def put_profile(client, headers, **body):
    return client.put("/api/v1/profile", json=body, headers=headers)


def test_every_listed_option_is_accepted(client, signed_in, post_headers):
    choices = client.get("/api/v1/options").json
    response = put_profile(
        client,
        post_headers,
        major=choices["majors"][0],
        standing=choices["standings"][0],
        graduationTarget=choices["graduationTargets"][-1],
    )
    assert response.status_code == 200
    assert (response.json["major"], response.json["standing"], response.json["graduationTarget"]) == (
        "Mini Synthetic B.S.", "Freshman", "Fall 2032"
    )


@pytest.mark.parametrize("field,value", [
    ("major", "Undeclared synthetic"),
    ("major", "mini synthetic b.s."),
    ("standing", "Graduate"),
    ("graduationTarget", "Fall 2026"),
    ("graduationTarget", "Spring 2033"),
    ("graduationTarget", "Someday"),
])
def test_values_outside_the_options_are_rejected(client, signed_in, post_headers, field, value):
    response = put_profile(client, post_headers, **{field: value})
    assert response.status_code == 400
    assert response.json["error"] == f"{field} must be one of the options from GET /api/v1/options"
    assert client.get("/api/v1/profile").json[field] == ""


def test_a_rejected_field_saves_nothing_from_the_same_request(client, signed_in, post_headers):
    response = put_profile(client, post_headers, name="Synthetic Student", standing="Graduate")
    assert response.status_code == 400
    assert client.get("/api/v1/profile").json["name"] == ""


def test_empty_strings_clear_the_fields(client, signed_in, post_headers):
    assert put_profile(client, post_headers, major="Synthetic B.S.", standing="Junior",
                       graduationTarget="Spring 2028").status_code == 200
    response = put_profile(client, post_headers, major="", standing="", graduationTarget="")
    assert response.status_code == 200
    assert (response.json["major"], response.json["standing"], response.json["graduationTarget"]) == ("", "", "")


def test_unchanged_stale_values_do_not_block_saving_other_fields(client, signed_in, post_headers, stored_major):
    from app.extensions import db

    stored_major(signed_in, "Retired synthetic program")
    signed_in.graduation_target = "Spring 2026"
    db.session.commit()

    # Settings sends the whole form back, including values that are no longer offered.
    response = put_profile(client, post_headers, name="Synthetic Student", major="Retired synthetic program",
                           graduationTarget="Spring 2026")
    assert response.status_code == 200
    assert (response.json["name"], response.json["major"], response.json["graduationTarget"]) == (
        "Synthetic Student", "Retired synthetic program", "Spring 2026"
    )


def test_changing_away_from_a_stale_value_still_needs_a_listed_option(client, signed_in, post_headers, stored_major):
    stored_major(signed_in, "Retired synthetic program")
    assert put_profile(client, post_headers, major="Another retired program").status_code == 400
    assert put_profile(client, post_headers, major="Synthetic B.S.").status_code == 200
