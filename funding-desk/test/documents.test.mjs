import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { PDFDocument, PDFName } from 'pdf-lib'
import { deliverable, fillForm, readForm } from '../src/documents.js'

async function fixture() {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const form = pdf.getForm()
  const name = form.createTextField('Applicant.Full name')
  name.setMaxLength(20)
  name.addToPage(page)
  form.createTextField('Statement').enableMultiline()
  form.createTextField('Existing').setText('Original')
  form.createTextField('Internal').enableReadOnly()
  form.createTextField('Signature')
  const consent = form.createCheckBox('Consent')
  consent.addToPage(page)
  consent.check()
  return pdf.save()
}

test('fills only blank editable text fields by exact name', async () => {
  const bytes = await fixture()
  assert.deepEqual(await readForm(bytes), [
    { label: 'Applicant.Full name', maxChars: 20 },
    { label: 'Statement' },
  ])
  const result = await fillForm(bytes, {
    'Applicant.Full name': 'Zoë García', Existing: 'Changed', Internal: 'No',
    Consent: 'No', Signature: 'No', Unknown: 'No',
  })
  const form = (await PDFDocument.load(result)).getForm()
  assert.equal(form.getTextField('Applicant.Full name').getText(), 'Zoë García')
  assert.equal(form.getTextField('Existing').getText(), 'Original')
  assert.equal(form.getTextField('Internal').getText(), undefined)
  assert.equal(form.getTextField('Signature').getText(), undefined)
  assert.ok(form.getCheckBox('Consent').isChecked())
  assert.deepEqual(await readForm(result), [{ label: 'Statement' }])
  await assert.rejects(fillForm(bytes, { 'Applicant.Full name': 'a'.repeat(21) }), /20/)
})

test('rejects signed PDFs and unsupported characters instead of losing data', async () => {
  const pdf = await PDFDocument.create()
  const field = pdf.getForm().createTextField('Approval')
  field.acroField.dict.set(PDFName.of('FT'), PDFName.of('Sig'))
  field.acroField.dict.set(PDFName.of('V'), pdf.context.obj({ Type: 'Sig' }))
  await assert.rejects(readForm(await pdf.save()), /signed/)
  await assert.rejects(fillForm(await fixture(), { Statement: '東京' }), /cannot display/)
  await assert.rejects(deliverable('Project', '東京', 'pdf'), /cannot display/)
  assert.equal(strFromU8(await deliverable('Project', '東京', 'txt')), 'Project\n\n東京')
})

test('exports paginated PDF and editable Word documents', async () => {
  const title = 'Project résumé'
  const text = 'Community & outreach — $1,200\n' + 'longword'.repeat(1200)
  const pdf = await PDFDocument.load(await deliverable(title, text, 'pdf'))
  assert.equal(pdf.getTitle(), title)
  assert.ok(pdf.getPageCount() > 1)
  const docx = unzipSync(await deliverable(title, text, 'docx'))
  const xml = strFromU8(docx['word/document.xml'])
  assert.ok(xml.includes(title))
  assert.ok(xml.includes('Community &amp; outreach — $1,200'))
  assert.ok(xml.includes('longword'.repeat(1200)))
})

test('exports UTF-8 text and preserves CSV rows without a title row', async () => {
  const csv = 'Item,Amount\r\n"Café, supplies",123'
  assert.equal(strFromU8(await deliverable('Budget', csv, 'csv')), csv)
  assert.equal(strFromU8(await deliverable('Budget', csv, 'txt')), `Budget\n\n${csv}`)
  await assert.rejects(deliverable('Budget', csv, 'xls'), /format/i)
  await assert.rejects(readForm(new Uint8Array([1, 2, 3])), /PDF/)
})
