"""두 계정에서 도형 서식 저장과 실행 취소, 다시 열기를 확인한다."""
import re

from playwright.sync_api import Page, expect

from browser_project import ORIGIN, run


def check_shapes(owner: Page, member: Page, project: str):
    for page in (owner, member):
        page.goto(f"{ORIGIN}/projects/{project}/slides")
        expect(page.get_by_role("button", name="도형 추가")).to_be_enabled()

    owner.get_by_label("추가할 도형").select_option("ellipse")
    owner.get_by_role("button", name="도형 추가").click()
    selected = owner.get_by_role("button", name="도형 타원", pressed=True)
    expect(selected).to_have_count(1)
    ellipse_id = selected.get_attribute("data-element")
    selector = f'[data-element="{ellipse_id}"]'
    peer_ellipse = member.locator(selector)
    expect(peer_ellipse).to_be_visible()
    peer_ellipse.focus()
    print("타원 삽입 후 상대 편집 화면에 표시", flush=True)

    width = owner.get_by_role("spinbutton", name=re.compile("너비"))
    height = owner.get_by_role("spinbutton", name=re.compile("높이"))
    width.fill("0")
    width.press("Tab")
    expect(width).to_have_value("200")
    width.fill("296")
    height.fill("106")
    fill = owner.get_by_label("채우기 색상", exact=True)
    # 시스템 색상 선택창에서 값을 고르면 발생하는 브라우저 이벤트
    fill.evaluate("""(input, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }""", "#416a39")
    owner.get_by_label("테두리 없음").check()
    peer_width = member.get_by_role("spinbutton", name=re.compile("너비"))
    expect(peer_width).to_have_value("296")
    expect(member.get_by_role("spinbutton", name=re.compile("높이"))).to_have_value("106")
    expect(member.get_by_label("채우기 색상", exact=True)).to_have_value("#416a39")
    expect(member.get_by_label("테두리 없음")).to_be_checked()
    print("크기와 채우기, 테두리 서식이 다른 계정에 반영됨", flush=True)

    owner.locator(selector).focus()
    owner.keyboard.press("Control+z")
    expect(peer_width).to_have_value("200")
    expect(member.get_by_label("채우기 색상", exact=True)).to_have_value("#bfd6f6")
    owner.keyboard.press("Control+Shift+z")
    expect(peer_width).to_have_value("296")
    expect(member.get_by_label("채우기 색상", exact=True)).to_have_value("#416a39")
    print("서식 변경을 되돌리고 다시 적용한 결과가 반영됨", flush=True)

    owner.set_viewport_size({"width": 390, "height": 844})
    owner.reload()
    owner.locator(selector).focus()
    expect(owner.get_by_role("spinbutton", name=re.compile("너비"))).to_have_value("296")
    expect(owner.get_by_role("spinbutton", name=re.compile("높이"))).to_have_value("106")
    expect(owner.get_by_label("채우기 색상", exact=True)).to_have_value("#416a39")
    expect(owner.get_by_label("테두리 없음")).to_be_checked()
    print("좁은 화면에서 새로고침 후 도형 서식 유지", flush=True)

    owner.get_by_label("추가할 도형").select_option("rect")
    owner.get_by_role("button", name="도형 추가").click()
    rect = owner.get_by_role("button", name="도형 사각형", pressed=True)
    expect(rect).to_have_count(1)
    rect_id = rect.get_attribute("data-element")
    peer_rect = member.locator(f'[data-element="{rect_id}"]')
    expect(peer_rect).to_be_visible()
    owner.keyboard.press("Control+z")
    expect(peer_rect).to_have_count(0)
    print("모바일 너비에서 사각형 삽입과 실행 취소 확인", flush=True)

    owner.get_by_label("추가할 도형").select_option("rect")
    owner.get_by_role("button", name="도형 추가").click()
    rect = owner.get_by_role("button", name="도형 사각형", pressed=True)
    expect(rect).to_be_visible()
    rect_id = rect.get_attribute("data-element")
    member.locator(f'[data-element="{rect_id}"]').focus()
    mode = owner.get_by_label("채우기 방식")
    mode.select_option("gradient")
    owner.get_by_label("시작 색상 코드").fill("#FD7822")
    owner.get_by_label("끝 색상 코드").fill("#3458C0")
    angle = owner.get_by_role("spinbutton", name=re.compile("그라디언트 각도"))
    angle.fill("135")
    radius = owner.get_by_role("spinbutton", name=re.compile("모서리 반경"))
    radius.fill("24")
    radius.press("Tab")
    peer_angle = member.get_by_role("spinbutton", name=re.compile("그라디언트 각도"))
    peer_radius = member.get_by_role("spinbutton", name=re.compile("모서리 반경"))
    expect(peer_angle).to_have_value("135")
    expect(peer_radius).to_have_value("24")
    expect(member.get_by_label("시작 색상 코드")).to_have_value("#FD7822")
    expect(member.get_by_label("끝 색상 코드")).to_have_value("#3458C0")
    owner.reload()
    owner.locator(f'[data-element="{rect_id}"]').focus()
    expect(angle).to_have_value("135")
    expect(radius).to_have_value("24")
    handle = owner.get_by_role("slider", name="모서리 반경 조절")
    handle.press("Shift+ArrowRight")
    expect(peer_radius).to_have_value("34")
    handle.press("Control+z")
    expect(peer_radius).to_have_value("24")
    handle.press("Control+Shift+z")
    expect(peer_radius).to_have_value("34")
    mode.select_option("solid")
    expect(member.get_by_label("채우기 방식")).to_have_value("solid")
    expect(member.get_by_label("채우기 색상", exact=True)).to_have_value("#fd7822")
    expect(peer_radius).to_have_value("34")
    print("그라디언트와 반경 저장, 재접속, 반경 되돌리기와 단색 복귀 확인", flush=True)



if __name__ == "__main__":
    run(check_shapes)
