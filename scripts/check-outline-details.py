"""공유 발표 구성에서 본문과 자세한 설명이 별도로 저장되는지 확인한다."""
import re
from uuid import uuid4

from playwright.sync_api import expect

from browser_project import ORIGIN, run


def select_item(page, title):
    flow = page.get_by_role("navigation", name="발표 흐름")
    flow.get_by_role("button", name=re.compile(re.escape(title))).click()


def check_outline(owner, member, project):
    path = f"{ORIGIN}/projects/{project}/outline"
    api = f"{ORIGIN}/v1/projects/{project}/outline"
    title = "배열의 조회"
    claim = "위치로 값을 찾는다"
    content = "인덱스로 원소에 접근한다."
    details = "세 번째 원소의 인덱스는 2다."
    revised = "인덱스가 0부터 시작하므로 다섯 번째 원소는 인덱스 4로 찾는다."
    legacy_title = "기존 발표 항목"
    legacy_text = "예전 구성에서 작성한 일반 본문입니다."

    # 세부 항목이 없던 기존 데이터 형식을 프로젝트의 저장 API로 준비한다
    current = owner.request.get(api)
    assert current.ok
    csrf = owner.request.get(f"{ORIGIN}/v1/auth/bootstrap").json()["csrfToken"]
    seeded = owner.request.put(api, headers={
        "Origin": ORIGIN, "X-CSRF-Token": csrf, "Idempotency-Key": str(uuid4()),
    }, data={
        "expectedVersion": current.json()["version"],
        "items": [{"title": legacy_title, "summary": legacy_text, "sourceIds": []}],
    })
    assert seeded.ok, f"기존 구성 준비 실패 {seeded.status} {seeded.text()}"

    owner.goto(path)
    article = owner.get_by_role("article")
    expect(article.get_by_text(legacy_text, exact=True)).to_be_visible()
    expect(article.get_by_role("heading", name="자세한 설명")).to_have_count(0)
    owner.get_by_role("button", name="+ 목차 추가", exact=True).click()
    add = owner.get_by_role("dialog", name="목차 추가")
    for label, value in [("슬라이드 제목", title), ("핵심 주장", claim), ("발표 내용", content), ("자세한 설명", details)]:
        add.get_by_role("textbox", name=label, exact=True).fill(value)
    add.get_by_role("button", name="목차 추가", exact=True).click()
    expect(add).to_have_count(0)
    owner.reload()
    select_item(owner, title)
    expect(article.get_by_text(claim, exact=True)).to_be_visible()
    expect(article.get_by_text(content, exact=True)).to_be_visible()
    expect(article.get_by_text(details, exact=True)).to_be_visible()
    print("발표 항목을 저장하고 새로고침한 뒤 핵심 주장과 본문, 자세한 설명을 확인", flush=True)

    member.goto(path)
    select_item(member, title)
    member.get_by_role("button", name="내용 편집").click()
    edit = member.get_by_role("dialog", name="발표 내용 수정")
    expect(edit.get_by_label("발표 내용", exact=True)).to_have_value(content)
    expect(edit.get_by_label("자세한 설명", exact=True)).to_have_value(details)
    edit.get_by_label("자세한 설명", exact=True).fill(revised)
    edit.get_by_role("button", name="저장", exact=True).click()
    expect(edit).to_have_count(0)
    owner.reload()
    select_item(owner, title)
    expect(article.get_by_text(claim, exact=True)).to_be_visible()
    expect(article.get_by_text(content, exact=True)).to_be_visible()
    expect(article.get_by_text(revised, exact=True)).to_be_visible()
    expect(article.get_by_text(details, exact=True)).to_have_count(0)
    select_item(owner, legacy_title)
    expect(article.get_by_text(legacy_text, exact=True)).to_be_visible()
    assert next(item for item in owner.request.get(api).json()["items"] if item["title"] == legacy_title)["summary"] == legacy_text
    print("팀원의 자세한 설명 수정이 공유되고 일반 본문과 기존 항목이 그대로 유지됨", flush=True)


if __name__ == "__main__":
    run(check_outline, sample=False)
