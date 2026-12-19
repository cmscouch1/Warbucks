import { PDFDocument, PDFName, PDFSignature, PDFTextField, rgb } from 'pdf-lib'

const loadFontkit = () => import('@pdf-lib/fontkit')
const loadWord = () => import('docx')
const regular = new URL('../node_modules/@fontsource/inter/files/inter-latin-400-normal.woff', import.meta.url)
const bold = new URL('../node_modules/@fontsource/inter/files/inter-latin-700-normal.woff', import.meta.url)

// Only the bundled font asset is fetched. The document never leaves this device.
async function fontBytes(url) {
  if (url.protocol === 'file:') return process.getBuiltinModule('fs').promises.readFile(url)
  const response = await fetch(url)
  if (!response.ok) throw new Error('Could not load the PDF font. Please try again.')
  return response.arrayBuffer()
}

async function embedFont(pdf, url, text) {
  const [{ default: fontkit }, bytes] = await Promise.all([loadFontkit(), fontBytes(url)])
  pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(bytes, { subset: true })
  const supported = new Set(font.getCharacterSet())
  for (const char of text) {
    if (!supported.has(char.codePointAt(0)) && !/[\r\n\t]/.test(char)) {
      throw new Error(`PDF font cannot display “${char}”. Use Word or plain text instead.`)
    }
  }
  return font
}

async function openForm(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('Choose a PDF file.')
  let pdf
  try {
    pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (cause) {
    throw new Error('Cannot open this PDF. Choose a valid, unencrypted PDF.', { cause })
  }
  // getForm() would discard XFA data; rewriting a signed file invalidates its signature.
  if (pdf.catalog.getAcroForm()?.dict.has(PDFName.of('XFA'))) {
    throw new Error('XFA forms are unsupported. Use a standard fillable PDF.')
  }
  const fields = pdf.getForm().getFields()
  if (fields.some(field => field instanceof PDFSignature && field.acroField.V())) {
    throw new Error('This PDF is signed. Choose an unsigned copy.')
  }
  const editable = fields.filter(field =>
    field instanceof PDFTextField && !field.isReadOnly() && !field.isPassword() &&
    !field.isFileSelector() && !field.isRichFormatted() &&
    (!field.acroField.V() || field.getText() === '') &&
    !/signature/i.test(field.getName())
  )
  return { pdf, editable }
}

export async function readForm(bytes) {
  const { editable } = await openForm(bytes)
  return editable.map(field => {
    const label = field.getName()
    const maxChars = field.getMaxLength()
    return maxChars === undefined ? { label } : { label, maxChars }
  })
}

export async function fillForm(bytes, values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('Provide answers keyed by PDF field name.')
  }
  const { pdf, editable } = await openForm(bytes)
  const updates = []
  for (const field of editable) {
    const label = field.getName()
    if (!Object.hasOwn(values, label)) continue
    const value = values[label]
    if (typeof value !== 'string') throw new Error(`Expected text for “${label}”.`)
    if (!value.trim()) continue
    const limit = field.getMaxLength()
    if (limit !== undefined && value.length > limit) {
      throw new Error(`“${label}” exceeds its ${limit} character limit.`)
    }
    updates.push([field, value])
  }
  if (!updates.length) return bytes.slice()
  const font = await embedFont(pdf, regular, updates.map(([, value]) => value).join(''))
  for (const [field, value] of updates) {
    field.setText(value)
    field.updateAppearances(font)
  }
  return pdf.save({ updateFieldAppearances: false })
}

async function wordDocument(title, text) {
  const { Document, Packer, Paragraph, TextRun } = await loadWord()
  const heading = new Paragraph({
    keepNext: true, spacing: { after: 300 },
    children: [new TextRun({ text: title, size: 40, bold: true, color: '173E42' })],
  })
  const body = text.split(/\r\n?|\n/).map(line => new Paragraph({
    spacing: { line: 320, after: 80 }, widowControl: true,
    children: [new TextRun({ text: line, size: 23, color: '202C36' })],
  }))
  const doc = new Document({ title, sections: [{ children: [heading, ...body] }] })
  return new Uint8Array(await Packer.toArrayBuffer(doc))
}

function* wrap(text, font, size, width) {
  const widths = new Map()
  const measure = char => {
    if (!widths.has(char)) widths.set(char, font.widthOfTextAtSize(char, size))
    return widths.get(char)
  }
  for (const paragraph of text.replaceAll('\t', '    ').split(/\r\n?|\n/)) {
    const chars = [...paragraph]
    let start = 0
    while (start < chars.length) {
      let end = start, lastSpace = -1, used = 0
      while (end < chars.length && used + measure(chars[end]) <= width) {
        if (chars[end] === ' ') lastSpace = end
        used += measure(chars[end++])
      }
      // Split oversized words (e.g. URLs) only if there's no word boundary.
      if (end < chars.length && chars[end] !== ' ' && lastSpace > start) end = lastSpace
      yield chars.slice(start, end).join('').trimEnd()
      start = end
      while (chars[start] === ' ') start++
    }
    if (!chars.length) yield ''
  }
}

async function pdfDocument(title, text) {
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  let page, y
  async function draw(content, url, size, leading, color) {
    const font = await embedFont(pdf, url, content)
    for (const line of wrap(content, font, size, 480)) {
      if (!page || y < 66) {
        page = pdf.addPage([612, 792])
        y = 710
      }
      if (line) page.drawText(line, { x: 66, y, font, size, color })
      y -= line ? leading : leading / 2
    }
  }
  await draw(title, bold, 21, 28, rgb(0.09, 0.24, 0.26))
  y -= 8
  await draw(text, regular, 11.5, 17, rgb(0.12, 0.17, 0.21))
  return pdf.save()
}

export async function deliverable(title, text, format) {
  if (typeof title !== 'string' || !title.trim() || typeof text !== 'string' || !text.trim()) {
    throw new Error('A title and answer are required.')
  }
  if (format === 'txt') return new TextEncoder().encode(`${title}\n\n${text}`)
  if (format === 'csv') return new TextEncoder().encode(text)
  if (format === 'docx') return wordDocument(title, text)
  if (format === 'pdf') return pdfDocument(title.normalize(), text.normalize())
  throw new Error('Unsupported document format.')
}
