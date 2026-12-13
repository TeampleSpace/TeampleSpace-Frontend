// 받은 파일을 이 이름으로 내려받게 한다
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(URL.revokeObjectURL.bind(URL), 1000, url)
  }
}
