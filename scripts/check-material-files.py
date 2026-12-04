"""서로 다른 형식의 파일을 올린 뒤 팀원 계정에서 원본과 본문을 확인한다."""
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile

from playwright.sync_api import expect

from browser_project import ORIGIN, run


def word_document():
    body = BytesIO()
    with ZipFile(body, "w") as document:
        document.writestr("[Content_Types].xml", """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>""")
        document.writestr("_rels/.rels", """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
        </Relationships>""")
        document.writestr("word/document.xml", """<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body><w:p><w:r><w:t>연결 리스트는 노드 사이의 연결을 저장한다</w:t></w:r></w:p></w:body>
        </w:document>""")
    return body.getvalue()


def check_uploads(owner, member, project):
    inputs = Path("backend/experiments/export/output")
    files = [
        {"name": "조사 발표.PPTX", "mimeType": "", "buffer": (inputs / "presentation.pptx").read_bytes()},
        {"name": "자료구조.docx", "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "buffer": word_document()},
        {"name": "첫 슬라이드.png", "mimeType": "image/png", "buffer": (inputs / "pdf-page-1.png").read_bytes()},
    ]
    path = f"{ORIGIN}/projects/{project}/materials"
    owner.goto(path)
    owner.get_by_role("button", name="파일 추가", exact=True).click()
    dialog = owner.get_by_role("dialog", name="자료 추가")
    picker = dialog.get_by_label("자료 파일")
    picker.set_input_files({"name": "지원하지 않는 파일.txt", "mimeType": "text/plain", "buffer": b"text"})
    expect(dialog.get_by_text("지원하지 않는 파일 형식이에요")).to_be_visible()
    expect(dialog.get_by_role("button", name="자료 추가", exact=True)).to_be_disabled()
    picker.set_input_files(files)
    expect(dialog.get_by_role("list", name="고른 파일").get_by_role("listitem")).to_have_count(3)
    dialog.get_by_role("button", name="자료 추가", exact=True).click()
    expect(dialog).not_to_be_visible(timeout=60000)
    owner.reload()
    for item in files:
        expect(owner.get_by_role("link", name=re.compile(re.escape(item["name"])))).to_be_visible()
    print("형식 오류 수정, 세 파일 업로드, 새로고침 후 목록 유지 확인", flush=True)

    member.goto(path)
    for item in files:
        name = item["name"]
        member.get_by_role("link", name=re.compile(re.escape(name))).click()
        opener = member.get_by_role("button", name="원문 보기", exact=True)
        expect(opener).to_be_visible(timeout=60000)
        opener.click()
        viewer = member.get_by_role("dialog", name="자료 보기", exact=True)
        if name.endswith(".png"):
            image = viewer.get_by_role("img", name=name)
            expect(image).to_be_visible()
            image.evaluate("(img) => img.decode()")
            assert image.evaluate("(img) => img.naturalWidth > 0")
        else:
            expected = "팀플 발표 자료를 함께 만드는 방법" if name.endswith(".PPTX") else "연결 리스트는 노드 사이의 연결을 저장한다"
            expect(viewer.get_by_text(expected, exact=False)).to_be_visible()
        with member.expect_download() as started:
            viewer.get_by_role("button", name="원본 파일 다운로드").click()
        download = started.value
        assert download.suggested_filename == name
        assert Path(download.path()).read_bytes() == item["buffer"], "저장한 원본과 파일 바이트가 다름"
        expect(viewer).to_be_visible()
        viewer.get_by_role("button", name="이전 화면으로 돌아가기").click()
        expect(viewer).not_to_be_visible()
        print(f"{name} 원문 미리보기와 다운로드 바이트 일치 확인", flush=True)


if __name__ == "__main__":
    run(check_uploads, sample=False)
