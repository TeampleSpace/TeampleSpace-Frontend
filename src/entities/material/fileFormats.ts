export const fileExtensions: Record<string, string[]> = {
  'application/pdf': ['pdf'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
  'application/vnd.ms-powerpoint': ['ppt'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/msword': ['doc'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
}

export function fileFormat(mime: string | null) {
  return (mime && fileExtensions[mime]?.[0].toUpperCase()) || '파일'
}
