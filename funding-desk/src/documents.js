import {
  AnnotationFlags, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFSignature, PDFTextField,
  adjustDimsForRotation, defaultTextFieldAppearanceProvider, layoutCombedText,
  layoutMultilineText, layoutSinglelineText, rgb,
} from 'pdf-lib'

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

function visible(widget, crop) {
  if (!crop || !widget.dict.has(PDFName.of('Rect'))) return false
  const { x, y, width, height } = widget.getRectangle()
  return width > 0 && height > 0 && !widget.hasFlag(AnnotationFlags.Hidden | AnnotationFlags.NoView) &&
    x < crop.x + crop.width && x + width > crop.x &&
    y < crop.y + crop.height && y + height > crop.y
}

function characterLimit(field) {
  // pdf-lib.getMaxLength() only looks at the terminal dictionary.
  const limit = field.acroField.getInheritableAttribute(PDFName.of('MaxLen'))
  return field.doc.context.lookupMaybe(limit, PDFNumber)?.asNumber()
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
  const onPage = new Map()
  for (const page of pdf.getPages()) {
    const crop = page.getCropBox()
    for (const ref of page.node.Annots()?.asArray() ?? []) onPage.set(pdf.context.lookup(ref), crop)
  }
  const isVisible = widget => visible(widget, onPage.get(widget.dict))
  const editable = fields.filter(field =>
    field instanceof PDFTextField && !field.isReadOnly() && !field.isPassword() &&
    !field.isFileSelector() && !field.isRichFormatted() &&
    (!field.acroField.V() || field.getText() === '') &&
    field.getName().trim() && !/signature/i.test(field.getName()) &&
    field.acroField.getWidgets().some(isVisible)
  )
  const counts = new Map()
  for (const field of fields) {
    const name = field.getName()
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const duplicate = editable.find(field => counts.get(field.getName()) > 1)
  if (duplicate) {
    throw new Error(`Duplicate PDF field “${duplicate.getName()}”. Use a form with unique names.`)
  }
  return { pdf, editable, isVisible }
}

export async function readForm(bytes) {
  const { editable } = await openForm(bytes)
  return editable.map(field => {
    const label = field.getName()
    const maxChars = characterLimit(field)
    return maxChars === undefined ? { label } : { label, maxChars }
  })
}

function fitsWidget(field, font, bounds, fontSize) {
  const options = { font, fontSize, bounds, alignment: field.getAlignment() }
  const text = field.getText()
  if (field.isMultiline()) {
    const layout = layoutMultilineText(text, options)
    return layout.lines.length * layout.lineHeight <= bounds.height &&
      layout.lines.every(line => line.width <= bounds.width)
  }
  if (field.isCombed()) {
    const cellCount = field.getMaxLength()
    const { cells } = layoutCombedText(text, { ...options, cellCount })
    return cells.every(cell => cell.width <= bounds.width / cellCount && cell.height <= bounds.height)
  }
  const { line } = layoutSinglelineText(text, options)
  return line.width <= bounds.width && line.height <= bounds.height
}

// pdf-lib clips overflow in the appearance even when the full value is in /V.
// Preserve the requested size when it fits, otherwise shrink to a readable size.
function checkedAppearance(field, widget, font) {
  const rotation = widget.getAppearanceCharacteristics()?.getRotation()
  const dims = adjustDimsForRotation(widget.getRectangle(), rotation)
  const inset = (widget.getBorderStyle()?.getWidth() ?? 0) + (field.isCombed() ? 0 : 1)
  const bounds = { x: 0, y: 0, width: dims.width - inset * 2, height: dims.height - inset * 2 }
  const style = widget.getDefaultAppearance() ?? ''
  const sizeOf = s => s?.match(/([\d.]+)\s+Tf/)?.[1]
  let size = Number(sizeOf(style) ?? sizeOf(field.acroField.getDefaultAppearance())) || 12
  if (!fitsWidget(field, font, bounds, size)) {
    let low = 6, high = Math.floor(size)
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      if (fitsWidget(field, font, bounds, mid)) low = mid + 1
      else high = mid - 1
    }
    if (high < 6) throw new Error(`Answer does not fit PDF field “${field.getName()}”. Shorten it or fill it manually.`)
    size = high
  }
  // Override only this appearance, not the sponsor's editing font or other widgets.
  const da = PDFName.of('DA')
  const original = widget.dict.get(da)
  widget.setDefaultAppearance(`${style}\n/${font.name} ${size} Tf`)
  const appearance = defaultTextFieldAppearanceProvider(field, widget, font)
  if (original) widget.dict.set(da, original)
  else widget.dict.delete(da)
  return appearance
}

function updateVisibleAppearances(field, font, isVisible) {
  // pdf-lib refreshes every child, including detached widgets without a
  // rectangle. Limit this pass to displayed copies, preserving the original tree.
  const key = PDFName.of('Kids')
  const original = field.acroField.dict.get(key)
  if (original) {
    const widgets = field.acroField.getWidgets()
    field.acroField.setKids(field.acroField.Kids().asArray().filter((_, i) => isVisible(widgets[i])))
  }
  try {
    field.updateAppearances(font, checkedAppearance)
  } finally {
    if (original) field.acroField.dict.set(key, original)
  }
}

export async function fillForm(bytes, values, { requireAll = false } = {}) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) {
    throw new Error('Provide answers keyed by PDF field name.')
  }
  const { pdf, editable, isVisible } = await openForm(bytes)
  const byName = new Map(editable.map(field => [field.getName(), field]))
  const updates = []
  for (const [label, value] of Object.entries(values)) {
    const field = byName.get(label)
    if (!field) {
      if (requireAll) throw new Error(`PDF field “${label}” is missing, filled or not editable.`)
      continue
    }
    if (typeof value !== 'string') throw new Error(`Expected text for “${label}”.`)
    if (!value.trim()) {
      if (requireAll) throw new Error(`Missing answer for PDF field “${label}”.`)
      continue
    }
    if (!field.isMultiline() && /[\r\n]/.test(value)) {
      throw new Error(`PDF field “${label}” requires a single line.`)
    }
    const limit = characterLimit(field)
    if (limit !== undefined && value.length > limit) {
      throw new Error(`“${label}” exceeds its ${limit} character limit.`)
    }
    if (field.isCombed() && !field.getMaxLength() && limit) field.setMaxLength(limit)
    updates.push([field, value])
  }
  if (!updates.length) return bytes.slice()
  const font = await embedFont(pdf, regular, updates.map(([, value]) => value).join(''))
  for (const [field, value] of updates) {
    // pdf-lib lays out CR and LF as separate breaks. Keep the exact reviewed
    // value in /V but render a Windows line ending as just one line break.
    const rendered = value.replaceAll('\r\n', '\n')
    field.setText(rendered)
    updateVisibleAppearances(field, font, isVisible)
    if (rendered !== value) field.acroField.setValue(PDFHexString.fromText(value))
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
