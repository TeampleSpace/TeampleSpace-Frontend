"""실제 프로젝트에서 서로 다른 두 계정의 슬라이드 위치를 확인한다."""
from playwright.sync_api import expect

from browser_project import ORIGIN, run


def check_viewers(owner, member, project):
    path = f"{ORIGIN}/projects/{project}/slides"
    owner.goto(path)
    member.goto(path)
    owner_marker = member.get_by_role("note", name="발표자, 1페이지 보는 중", exact=True)
    first = owner.get_by_role("note", name="자료팀원, 1페이지 보는 중", exact=True)
    second = owner.get_by_role("note", name="자료팀원, 2페이지 보는 중", exact=True)
    expect(owner_marker).to_be_visible()
    expect(first).to_be_visible()
    print("첫 페이지에서 두 계정이 서로의 위치를 확인", flush=True)

    member.mouse.move(2, 2)
    assert member.evaluate("!document.elementFromPoint(2, 2).closest('[aria-label=\"슬라이드 편집\"]')")
    member.keyboard.press("PageDown")
    links = member.get_by_role("navigation", name="슬라이드 목록").get_by_role("link")
    expect(links.nth(1)).to_have_attribute("aria-current", "page")
    expect(second).to_be_visible()
    expect(first).to_have_count(0)
    print("캔버스 밖에서 키보드로 두 번째 페이지 이동 확인", flush=True)

    member.reload()
    expect(links.nth(1)).to_have_attribute("aria-current", "page")
    owner.reload()
    expect(second).to_be_visible()
    expect(owner_marker).to_be_visible()
    print("두 브라우저 새로고침 후 페이지 복원 확인", flush=True)

    expand = member.get_by_role("button", name="메뉴 펼치기")
    if expand.is_visible():
        expand.click()
    materials = member.get_by_role("navigation", name="내 프로젝트").get_by_role("link", name="자료", exact=True)
    materials.click()
    expect(member).to_have_url(f"{ORIGIN}/projects/{project}/materials")
    people = owner.get_by_role("list", name="지금 함께 보는 팀원")
    expect(people).to_contain_text("자료 보는 중")
    expect(second).to_have_count(0)
    print("자료로 이동했을 때 페이지 표시 해제 확인", flush=True)

    member.goto(path)
    expect(first).to_be_visible()
    member.close()
    expect(first).to_have_count(0, timeout=35000)
    expect(people).to_have_count(0, timeout=35000)
    print("팀원의 편집 창을 닫으면 페이지 표시와 접속 목록에서 사라짐", flush=True)


if __name__ == "__main__":
    run(check_viewers)
