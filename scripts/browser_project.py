"""로컬 SMTP와 실제 API로 두 계정의 브라우저와 공유 프로젝트를 준비한다."""
import re
from email import policy
from email.parser import BytesParser
from queue import Queue
from uuid import uuid4

from aiosmtpd.controller import Controller
from playwright.sync_api import expect, sync_playwright


ORIGIN = "http://127.0.0.1:5173"


class Mailbox:
    def __init__(self):
        self.messages = Queue()

    async def handle_DATA(self, server, session, envelope):
        message = BytesParser(policy=policy.default).parsebytes(envelope.content)
        self.messages.put((envelope.rcpt_tos, message.get_content()))
        return "250 OK"


def sign_in(page, name, mailbox):
    email = f"{uuid4()}@example.test"
    page.goto(f"{ORIGIN}/login")
    page.get_by_role("textbox", name="이메일", exact=True).fill(email)
    page.get_by_role("button", name="인증 코드 받기").click()
    recipients, message = mailbox.messages.get(timeout=20)
    assert recipients == [email], "다른 계정에 인증 메일이 전달됨"
    code = re.search(r"인증 코드: (\d{6})", message)
    assert code, "인증 메일에 코드가 없음"
    page.get_by_label("인증 코드", exact=True).fill(code.group(1))
    page.get_by_role("button", name="로그인", exact=True).click()
    page.get_by_label("이름", exact=True).fill(name)
    page.get_by_label("이용약관 동의 (필수)").check()
    page.get_by_label("개인정보 수집 및 이용 동의 (필수)").check()
    page.get_by_role("button", name="동의 후 시작하기").click()
    expect(page).to_have_url(f"{ORIGIN}/")


def post(page, path, data=None):
    bootstrap = page.request.get(f"{ORIGIN}/v1/auth/bootstrap")
    assert bootstrap.ok, f"세션 확인 실패 {bootstrap.status}"
    headers = {
        "Origin": ORIGIN,
        "X-CSRF-Token": bootstrap.json()["csrfToken"],
        "Idempotency-Key": str(uuid4()),
    }
    response = page.request.post(f"{ORIGIN}/v1{path}", data=data, headers=headers)
    assert response.ok, f"프로젝트 준비 실패 {response.status} {response.text()}"
    return response



def create_project(owner, member, sample):
    project = post(owner, "/projects", {"name": "슬라이드 공동 편집"}).json()["id"]
    invitation = post(owner, f"/projects/{project}/invitations", {"rotate": False}).json()["url"]
    token = invitation.rsplit("/", 1)[-1]
    post(member, f"/invitations/{token}/accept")
    if sample:
        post(owner, f"/projects/{project}/sample-presentation")
    return project


def run(check, *, sample=True):
    mailbox = Mailbox()
    smtp = Controller(mailbox, hostname="127.0.0.1", port=1025)
    smtp.start()
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(channel="chrome")
            try:
                owner, member = [
                    browser.new_context(viewport={"width": 1440, "height": 950}).new_page()
                    for _ in range(2)
                ]
                expect.set_options(timeout=15000)
                sign_in(owner, "발표자", mailbox)
                sign_in(member, "자료팀원", mailbox)
                owner_id = owner.request.get(f"{ORIGIN}/v1/me").json()["id"]
                member_id = member.request.get(f"{ORIGIN}/v1/me").json()["id"]
                assert owner_id != member_id, "두 브라우저의 계정이 같음"
                project = create_project(owner, member, sample)
                check(owner, member, project)
            finally:
                browser.close()
    finally:
        smtp.stop()
