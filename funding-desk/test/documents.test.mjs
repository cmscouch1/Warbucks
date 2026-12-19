import assert from 'node:assert/strict'
import test from 'node:test'
import { strFromU8, unzipSync } from 'fflate'
import { AnnotationFlags, PDFDocument, PDFName, PDFNumber, decodePDFRawStream } from 'pdf-lib'
import { deliverable, fillForm, readForm } from '../src/documents.js'
import { attach, discard, packet } from '../src/files.js'

async function fixture() {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const form = pdf.getForm()
  const name = form.createTextField('Applicant.Full name')
  name.setMaxLength(20)
  name.addToPage(page)
  const statement = form.createTextField('Statement')
  statement.enableMultiline()
  statement.addToPage(page, { width: 350, height: 100 })
  statement.setFontSize(12)
  const existing = form.createTextField('Existing')
  existing.addToPage(page)
  existing.setText('Original')
  const internal = form.createTextField('Internal')
  internal.addToPage(page)
  internal.enableReadOnly()
  form.createTextField('Signature').addToPage(page)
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

test('PDF targets must be visible and unambiguous, but one field may have multiple widgets', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const form = pdf.getForm()
  form.createTextField('No widgets')
  form.createTextField('Detached').addToPage(page)
  page.node.Annots().remove(0)
  const noRect = form.createTextField('No rectangle')
  noRect.addToPage(page)
  noRect.acroField.getWidgets()[0].dict.delete(PDFName.of('Rect'))
  const hidden = form.createTextField('Internal')
  hidden.addToPage(page)
  hidden.acroField.getWidgets()[0].setFlag(AnnotationFlags.Hidden)
  const name = form.createTextField('Applicant')
  name.addToPage(page)
  name.addToPage(pdf.addPage())
  const source = await pdf.save()
  assert.deepEqual(await readForm(source), [{ label: 'Applicant' }])
  const filled = await PDFDocument.load(await fillForm(source, { Applicant: 'Sam' }))
  assert.equal(filled.getForm().getTextField('Applicant').getText(), 'Sam')
  const duplicate = form.createTextField('Other')
  duplicate.addToPage(page)
  duplicate.acroField.setPartialName('Applicant')
  const ambiguous = await pdf.save()
  await assert.rejects(readForm(ambiguous), /duplicate.*Applicant/i)
  await assert.rejects(fillForm(ambiguous, { Applicant: 'Sam' }), /duplicate.*Applicant/i)
  duplicate.setText('Existing')
  await assert.rejects(readForm(await pdf.save()), /duplicate.*Applicant/i)
})

function appearance(field) {
  const stream = field.acroField.getWidgets()[0].getAppearances().normal
  return strFromU8(decodePDFRawStream(stream).decode())
}

test('off-page PDF widgets are neither prompts nor constraints on visible copies', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([612, 792])
  page.setCropBox(0, 0, 300, 400)
  const form = pdf.getForm()
  form.createTextField('Outside').addToPage(page, { x: 500, y: 100, width: 50, height: 30 })
  const name = form.createTextField('Name')
  name.addToPage(page, { x: 50, y: 100 })
  name.addToPage(page, { x: 500, y: 100, width: 5, height: 5 })
  name.addToPage(page)
  name.acroField.getWidgets()[2].dict.delete(PDFName.of('Rect'))
  const source = await pdf.save()
  assert.deepEqual(await readForm(source), [{ label: 'Name' }])
  const filled = await PDFDocument.load(await fillForm(source, { Name: 'Sam' }))
  const result = filled.getForm().getTextField('Name')
  assert.equal(result.getText(), 'Sam')
  assert.equal(result.acroField.getWidgets().length, 3)
  assert.match(appearance(result), /<[\dA-F]+> Tj/i)
})

test('PDF import and export honor inherited limits and reject clipped or flattened answers', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const title = pdf.getForm().createTextField('Project.Title')
  title.addToPage(page, { width: 55, height: 20 })
  title.setFontSize(12)
  title.acroField.getParent().dict.set(PDFName.of('MaxLen'), PDFNumber.of(12))
  const bytes = await pdf.save()
  assert.deepEqual(await readForm(bytes), [{ label: 'Project.Title', maxChars: 12 }])
  await assert.rejects(fillForm(bytes, { 'Project.Title': 'a'.repeat(13) }), /12 character/)
  await assert.rejects(fillForm(bytes, { 'Project.Title': 'A\nB' }), /single.line/i)
  await assert.rejects(fillForm(bytes, { 'Project.Title': 'W'.repeat(10) }), /fit.*Project.Title/i)
  const sized = await PDFDocument.load(await fillForm(bytes, { 'Project.Title': 'W'.repeat(6) }))
  const resizedTitle = sized.getForm().getTextField('Project.Title')
  assert.match(appearance(resizedTitle), / [678] Tf/)
  assert.equal(resizedTitle.getText(), 'W'.repeat(6))
  const multiline = await fixture()
  await assert.rejects(fillForm(multiline, { Statement: 'line\n'.repeat(25) }), /fit.*Statement/i)
  const result = await PDFDocument.load(await fillForm(multiline, { Statement: 'First\r\nSecond' }))
  const statement = result.getForm().getTextField('Statement')
  assert.equal(statement.getText(), 'First\r\nSecond')
  assert.equal(appearance(statement).match(/ Tj/g).length, 2)
})

const item = { title: 'Test grant', sponsor: 'Sponsor' }
const reviewed = { label: 'Title', prompt: 'Title', kind: 'entry', reviewed: true, format: 'txt', text: 'Some title' }

test('packet revalidates all reviewed fields before producing any files', async () => {
  await assert.rejects(packet({ item, fields: [] }), /review/i)
  for (const change of [{ maxChars: 4 }, { minWords: 3 }, { text: ' ' }, { text: undefined }]) {
    await assert.rejects(packet({ item, fields: [{ ...reviewed, ...change }] }), /Title/)
  }
  const proof = { kind: 'proof', reviewed: true, label: 'Transcript' }
  await assert.rejects(packet({ item, fields: [proof] }), /Transcript/)
  const separateProof = { ...proof, separate: true }
  await assert.rejects(packet({ item, fields: [{ ...separateProof, pdf: true }] }), /Transcript/)
  await assert.rejects(packet({ item, fields: [{ ...separateProof, file: { id: 'x', name: 'A' } }] }), /Transcript/)
  const separate = unzipSync(await packet({ item, fields: [{ ...proof, separate: true }] }))
  assert.match(strFromU8(separate['Review checklist.txt']), /Handled separately/)
  const pdfField = { ...reviewed, pdf: true }
  await assert.rejects(packet({ item, fields: [pdfField] }), /PDF/)
  await assert.rejects(packet({ item, fields: [pdfField, pdfField] }), /duplicate/i)
})

test('packet preserves original files and refuses a missing file or stale PDF target', async t => {
  const blobs = new Map()
  t.after(() => delete globalThis.indexedDB)
  globalThis.indexedDB = {
    open() {
      const request = {}
      request.result = {
        transaction() {
          const tx = {
            objectStore: () => ({
              put: (file, id) => ({ result: blobs.set(id, file) }),
              get: id => ({ result: blobs.get(id) }),
              delete: id => ({ result: blobs.delete(id) }),
            }),
          }
          queueMicrotask(() => tx.oncomplete())
          return tx
        },
        close() {},
      }
      queueMicrotask(() => request.onsuccess())
      return request
    },
  }
  await assert.rejects(attach(new File([], 'empty.txt')), /non-empty/)
  const pdf = await attach(new File([await fixture()], 'form.pdf'))
  const file = await attach(new File(['Proof'], 'evidence.txt'))
  const proof = { label: 'Transcript', kind: 'proof', reviewed: true, file }
  const field = { ...reviewed, pdf: true, pdfName: 'Applicant.Full name', text: 'Sam' }
  const fields = [field, proof]
  const files = unzipSync(await packet({ item, fields, pdf }))
  assert.equal(strFromU8(files['2-evidence.txt']), 'Proof')
  const filled = await PDFDocument.load(files['filled-form.pdf'])
  assert.equal(filled.getForm().getTextField(field.pdfName).getText(), 'Sam')
  for (const pdfName of ['Missing', 'Existing', 'Internal']) {
    await assert.rejects(packet({ item, pdf, fields: [{ ...field, pdfName }] }), new RegExp(pdfName))
  }
  await discard(file)
  await assert.rejects(packet({ item, fields, pdf }), /Reattach evidence.txt/)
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
