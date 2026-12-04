"""브라우저를 닫은 뒤의 자료 조사와 동시 편집 충돌을 확인한다."""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from queue import Empty, Queue
from threading import Thread

from playwright.sync_api import expect

from browser_project import ORIGIN, post, run


class ResearchProvider(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/responses":
            self.send_error(404)
            return
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        reply = Queue(maxsize=1)
        self.server.requests.put((json.loads(request["input"]), reply))
        try:
            text = reply.get(timeout=70)
        except Empty:
            self.send_error(504)
            return
        url = "https://example.org/research"
        result = {"markdown": text + " [1]", "sources": [{"title": "수업 자료", "url": url}]}
        if "edits" in request["text"]["format"]["schema"]["properties"]:
            result = {"edits": [{"block": 0, "before": "", "after": text + " {{research:1}}\n\n"}],
                      "order": [], "sources": result["sources"]}
        output = [
            {"type": "web_search_call", "action": {"sources": [{"type": "url", "url": url}]}},
            {"type": "message", "phase": "final_answer", "content": [
                {"type": "output_text", "text": json.dumps(result, ensure_ascii=False)}
            ]}
        ]
        data = json.dumps({"status": "completed", "output": output}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def start(page, topic, operation="append"):
    page.get_by_role("button", name="이 자료에 AI 조사").click()
    dialog = page.get_by_role("dialog", name="AI 자료 조사")
    dialog.get_by_label("조사 결과 사용 방법").select_option(operation)
    dialog.get_by_label("조사할 주제").fill(topic)
    with page.expect_response(lambda res: res.url.endswith("/research-jobs") and res.request.method == "POST") as submitted:
        dialog.get_by_role("button", name="조사 시작").click()
    assert submitted.value.ok, f"조사 등록 실패 {submitted.value.status} {submitted.value.text()}"
    job = submitted.value.json()
    assert job["research"]["operation"] == operation
    return job["id"]


def open_result(page, topic):
    page.get_by_role("button", name="자료조사 현황").click()
    history = page.get_by_role("dialog", name="자료조사 현황")
    history.get_by_role("button", name=re.compile(re.escape(topic) + r".*완료", re.S)).click()
    return page.get_by_role("dialog", name="AI 자료 조사")


def check(owner, member, project, requests):
    item = post(owner, f"/projects/{project}/materials/memo", {
        "title": "스택 조사", "markdown": "스택은 마지막에 넣은 원소를 먼저 꺼낸다."
    }).json()["material"]
    url = f"{ORIGIN}/projects/{project}/materials?material={item['id']}"
    owner_context = owner.context
    for page in (owner, member):
        page.goto(url)
        expect(page.get_by_role("textbox", name="메모 내용")).to_contain_text("스택은 마지막에")
    job = start(owner, "스택 연산 조사")
    request, reply = requests.get(timeout=30)
    assert request["topic"] == "스택 연산 조사"
    owner.close()
    reply.put("스택에서 제거할 원소는 맨 위에 있다.")
    result = open_result(member, "스택 연산 조사")
    result.get_by_role("button", name="반영한 자료 열기").click()
    expect(member.get_by_role("textbox", name="메모 내용")).to_contain_text("제거할 원소는 맨 위에 있다.")
    saved = member.request.get(f"{ORIGIN}/v1/jobs/{job}").json()
    assert saved["research"]["appliedMaterialId"] == item["id"]
    member.reload()
    expect(member.get_by_role("textbox", name="메모 내용")).to_contain_text("스택은 마지막에")
    expect(member.get_by_role("textbox", name="메모 내용")).to_contain_text("제거할 원소는 맨 위에 있다.")
    print("요청한 탭을 닫은 뒤 팀원이 조사 결과와 저장된 원문을 확인", flush=True)

    owner = owner_context.new_page()
    owner.goto(url)
    editor = owner.get_by_role("textbox", name="메모 내용")
    expect(editor).to_contain_text("제거할 원소는 맨 위에 있다.")
    job = start(member, "스택 충돌 검사", "organize")
    _, reply = requests.get(timeout=30)
    member.get_by_role("button", name="창 닫기").click()
    with owner.expect_response(lambda res: res.url.endswith(f"/materials/{item['id']}") and res.request.method == "PATCH") as saved:
        editor.fill("팀원이 조사 중 작성한 원문")
        editor.press("Tab")
    assert saved.value.ok
    reply.put("충돌한 조사 본문")
    result = open_result(member, "스택 충돌 검사")
    expect(result.get_by_text(re.compile("자동 반영하지 못했어요"))).to_be_visible()
    expect(result.get_by_text(re.compile("충돌한 조사 본문"))).to_be_visible()
    actual = member.request.get(f"{ORIGIN}/v1/jobs/{job}").json()
    assert actual["research"].get("applicationConflict") is True
    owner.reload()
    expect(owner.get_by_role("textbox", name="메모 내용")).to_have_text("팀원이 조사 중 작성한 원문")
    print("팀원이 수정한 본문을 유지하고 미반영 정리 결과를 조사 현황에서 확인", flush=True)

    markdown = "기존 자료의 설명을 보존한다. " * 650 + "원문 마지막 문장"
    long_memo = post(owner, f"/projects/{project}/materials/memo", {"title": "긴 자료", "markdown": markdown}).json()["material"]
    owner.goto(f"{ORIGIN}/projects/{project}/materials?material={long_memo['id']}")
    expect(owner.get_by_role("textbox", name="메모 내용")).to_contain_text("원문 마지막 문장")
    job = start(owner, "긴 원문 수정", "revise")
    _, reply = requests.get(timeout=30)
    reply.put("근거를 보강한 서론")
    result = owner.get_by_role("dialog", name="AI 자료 조사")
    result.get_by_role("button", name="반영한 자료 열기").click()
    expect(owner.get_by_role("textbox", name="메모 내용")).to_contain_text("근거를 보강한 서론")
    expect(owner.get_by_role("textbox", name="메모 내용")).to_contain_text("원문 마지막 문장")
    actual = owner.request.get(f"{ORIGIN}/v1/jobs/{job}").json()
    assert actual["research"]["appliedMaterialId"] == long_memo["id"]
    assert len(actual["resultRef"]["markdown"]) > 8000
    print("8000자가 넘는 원문의 수정 결과와 마지막 문장이 유지되는 것을 확인", flush=True)


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 6124), ResearchProvider) as server:
        server.requests = Queue()
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            run(lambda owner, member, project: check(owner, member, project, server.requests), sample=False)
        finally:
            server.shutdown()
            thread.join()
