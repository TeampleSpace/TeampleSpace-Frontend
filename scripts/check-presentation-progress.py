"""실제 두 계정으로 발표자료 생성 재시도와 조사 근거가 있는 스택 슬라이드를 확인한다."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from queue import Queue
from threading import Thread
from uuid import uuid4

from playwright.sync_api import expect

from browser_project import ORIGIN, post, run


SOURCE = "편집 기록으로 이해하는 스택"
SOURCE_TEXT = "편집 기록에 초안, 교정, 확정을 차례로 push한다. pop을 한 번 호출하면 가장 최근의 확정이 제거되고 교정이 맨 위에 남는다."
DETAIL = "되돌리기를 한 번 실행한 뒤 새로운 맨 위 원소를 설명한다."
POINTS = [
    ("확정", "마지막에 추가한 확정 기록은 되돌리기를 한 번 실행하면 먼저 제거된다."),
    ("교정", "확정 기록을 꺼낸 뒤에는 바로 아래에 있던 교정이 맨 위에 남는다."),
    ("초안", "처음 추가한 초안 기록은 두 번의 되돌리기를 거치기 전까지 아래에 남는다."),
]


def point(head, body):
    return {"head": head, "body": body, "figure": ""}


def slide_result():
    slide = {"item": 1, "layout": "stack", "title": "마지막 기록부터 되돌린다",
             "message": "스택의 맨 위에서 마지막 편집을 취소한다.", "figure": "",
             "points": [point(*entry) for entry in POINTS], "sourceNumbers": [1]}
    closing = {"layout": "list", "title": "기록의 순서 확인", "message": "", "figure": "",
               "points": [point("확인", "되돌리기 전후의 맨 위 기록을 비교한다."),
                          point("적용", "다음 편집 기록은 교정 위에 쌓인다.")]}
    deck = {"title": "스택과 편집 기록", "subtitle": "되돌리기의 동작 원리", "style": "focus",
            "slides": [slide], "closing": closing}
    return {"status": "completed", "output": [{"type": "message", "content": [
        {"type": "output_text", "text": json.dumps(deck, ensure_ascii=False)}]}]}


class Provider(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/responses":
            self.send_error(404)
            return
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        reply = Queue()
        self.server.requests.put((payload, reply))
        status = reply.get(timeout=90)
        body = json.dumps(slide_result() if status == 200 else {"error": {"message": "test failure"}}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def put(page, path, data):
    token = page.request.get(f"{ORIGIN}/v1/auth/bootstrap").json()["csrfToken"]
    response = page.request.put(f"{ORIGIN}/v1{path}", data=data,
                                headers={"Origin": ORIGIN, "X-CSRF-Token": token,
                                         "Idempotency-Key": str(uuid4())})
    assert response.ok, f"초기 자료 준비 실패 {response.status} {response.text()}"


def seed(owner, project):
    path = f"/projects/{project}"
    material = post(owner, path + "/materials/memo", {"title": SOURCE, "markdown": SOURCE_TEXT}).json()["material"]
    put(owner, path + "/outline", {"expectedVersion": 1, "items": [
        {"title": "스택과 되돌리기", "summary": "핵심 내용\n스택은 후입선출 구조다.\n\n자세한 설명\n" + DETAIL,
         "sourceIds": [material["id"]]}]})
    templates = owner.request.get(f"{ORIGIN}/v1/templates").json()["items"]
    template = next(t for t in templates if t["key"] == "pitch-dark")
    put(owner, path + "/design-settings", {"mode": "template", "expectedVersion": 1,
        "templateId": template["id"], "templateVersion": template["version"]})


def test_generation(owner, member, project, requests):
    seed(owner, project)
    path = f"{ORIGIN}/projects/{project}/slides"
    owner.goto(path)
    member.goto(path)
    owner.get_by_role("button", name="PPT 만들기", exact=True).click()
    for status in (400, 200):
        owner.get_by_role("button", name="초안 생성", exact=True).click()
        approve = member.get_by_role("button", name="승인하기", exact=True)
        expect(approve).to_be_visible(timeout=20000)
        approve.click()
        payload, reply = requests.get(timeout=40)
        actual = json.loads(payload["input"])
        assert actual["sources"][0]["title"] == SOURCE and SOURCE_TEXT in actual["sources"][0]["text"]
        assert DETAIL in actual["items"][0]["summary"] and actual["items"][0]["sourceNumbers"] == [1]
        owner.get_by_role("button", name="생성 진행 보기", exact=True).click(timeout=20000)
        dialog = owner.get_by_role("dialog", name="발표자료를 만들고 있어요")
        running = dialog.locator('[data-state="running"]')
        expect(running.get_by_role("status")).to_contain_text("발표 구성과 근거")
        assert running.get_by_role("progressbar").count() == 0, "진행률이 없는 작업에 수치를 표시함"
        if status == 400:
            reply.put(status)
            failed = owner.get_by_role("dialog", name="발표자료를 완성하지 못했어요")
            failed.get_by_role("button", name="다시 생성", exact=True).click(timeout=30000)
            continue
        owner.emulate_media(reduced_motion="no-preference")
        bars = running.locator("i")
        assert any(name != "none" for name in bars.evaluate_all("(xs) => xs.map(x => getComputedStyle(x).animationName)"))
        owner.emulate_media(reduced_motion="reduce")
        assert all(name == "none" for name in bars.evaluate_all("(xs) => xs.map(x => getComputedStyle(x).animationName)"))
        dialog.get_by_role("button", name="창 닫기", exact=True).click()
        owner.reload()
        owner.get_by_role("button", name="생성 진행 보기", exact=True).click()
        expect(dialog).to_be_visible()
        reply.put(status)

    completed = owner.get_by_role("dialog", name="발표자료가 완성됐어요")
    completed.get_by_role("button", name="생성 결과 보기", exact=True).click(timeout=30000)
    snapshot = owner.request.get(f"{ORIGIN}/v1/projects/{project}/sync-snapshot?scope=editor")
    assert snapshot.ok
    slides = snapshot.json()["presentation"]["slides"]
    source_line = "출처: " + SOURCE
    index, slide = next((i, s) for i, s in enumerate(slides)
                        if any(e["content"].get("text") == source_line for e in s["elements"]))
    elements = slide["elements"]
    texts = {e["content"]["text"]: e for e in elements if e["type"] == "text"}
    labels = [texts[head] for head, _body in POINTS]
    rects = [e for e in elements if e["type"] == "shape" and e["content"].get("shape") == "rect"]
    nodes = []
    for label in labels:
        box = label["geometry"]
        center_x = box["x"] + box["width"] / 2
        center_y = box["y"] + box["height"] / 2
        enclosed = [e for e in rects if e["geometry"]["x"] <= center_x < e["geometry"]["x"] + e["geometry"]["width"]
                    and e["geometry"]["y"] <= center_y < e["geometry"]["y"] + e["geometry"]["height"]]
        nodes.append(min(enclosed, key=lambda e: e["geometry"]["width"] * e["geometry"]["height"]))
    assert len({e["id"] for e in nodes}) == 3, "서로 다른 스택 원소가 편집 가능한 도형으로 나뉘어야 한다"
    for page in (owner, member):
        page.reload()
        links = page.get_by_role("navigation", name="슬라이드 목록").get_by_role("link")
        links.nth(index).click()
        stage = page.get_by_role("region", name="슬라이드 편집")
        for text in [source_line, *[value for pair in POINTS for value in pair]]:
            expect(stage.get_by_text(text, exact=True)).to_be_visible()
        positions = []
        for item in labels:
            positions.append(stage.locator(f'[data-element="{item["id"]}"]').bounding_box())
        assert all(p is not None and p["width"] > 0 and p["height"] > 0 for p in positions)
        assert max(p["x"] for p in positions) - min(p["x"] for p in positions) < 2
        assert all(a["y"] + a["height"] <= b["y"] + 1 for a, b in zip(positions, positions[1:]))
    middle = member.locator(f'[data-element="{labels[1]["id"]}"]')
    middle.press("Enter")
    editor = member.get_by_role("textbox", name="텍스트 편집")
    expect(editor).to_have_value("교정")
    editor.press("Escape")
    print("실제 두 계정으로 실패 후 재생성, 창 닫기와 새로고침, 움직임 감소를 확인했다.")
    print("공급자 입력의 원문과 구성 상세, 생성한 스택의 레이블과 본문 및 출처, 글 편집 진입을 확인했다.")


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 6125), Provider) as service:
        service.requests = Queue()
        thread = Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            run(lambda owner, member, project: test_generation(owner, member, project, service.requests), sample=False)
        finally:
            service.shutdown()
            thread.join()
