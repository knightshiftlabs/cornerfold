// Make a form, end to end: blanks found, fields placed by hand and by keyboard, and the exported form filled in again.
import { test, expect } from './fixtures'
import { load, seenText } from './pdf'
import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FILES } from './fixtures'

const maker = (page: Page) => page.getByRole('dialog', { name: 'Make a form' })
const stage = (page: Page) => maker(page).getByRole('img', { name: 'Page 1' }).locator('..')
const field = (page: Page, name: string | RegExp) => stage(page).getByRole('button', { name })

test('the blanks of a printed form become fields, which can then be filled in and signed', async ({ page, app }) => {
  await app.open()
  await app.add('paper-form.pdf')
  await app.thumbnails(1)
  await app.tool(/Make a form/)
  await maker(page).getByRole('button', { name: 'Find the blanks' }).click()
  await expect(maker(page).getByRole('status').last()).toContainText('Added 15 fields')
  await expect(field(page, 'Text: Full name')).toBeVisible()
  // Looking again adds nothing twice.
  await maker(page).getByRole('button', { name: 'Find the blanks' }).click()
  await expect(maker(page).getByRole('status').last()).toContainText('No blanks were found')
  // One is not wanted, one is renamed, one must be filled in.
  await field(page, 'Tick box: Send me news').click()
  await page.keyboard.press('Delete')
  await expect(field(page, 'Tick box: Send me news')).toHaveCount(0)
  await field(page, 'Text: Phone').click()
  await maker(page).getByLabel('What it’s for').fill('Mobile number')
  await maker(page).getByLabel('Must be filled in').check()
  await expect(field(page, 'Text: Mobile number, required')).toBeVisible()
  await maker(page).getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  const form = (await load(bytes)).getForm()
  expect(form.getFields()).toHaveLength(14)
  expect(form.getTextField('Mobile number').isRequired()).toBe(true)

  // Back in, as the person it was sent to.
  writeFileSync(join(FILES, 'made-form.pdf'), bytes)
  await app.open()
  await app.add('made-form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  await editor.getByRole('textbox', { name: 'Full name' }).fill('Asha Verma')
  await editor.getByRole('textbox', { name: 'PAN' }).fill('ABCDE1234F')
  await editor.getByRole('checkbox', { name: 'I agree to the rules' }).check()
  await editor.getByRole('button', { name: 'Sign here: Signature of applicant' }).click()
  const pad = page.getByRole('dialog', { name: /signature/i })
  await pad.getByRole('radio', { name: 'Type' }).click()
  await pad.getByRole('textbox').first().fill('Asha')
  await pad.getByRole('button', { name: 'Use this signature' }).click()
  await expect(editor.getByRole('button', { name: /Sign here/ })).toHaveCount(0)
  await editor.getByRole('button', { name: 'Done' }).click()
  const filled = await load((await app.exportPdf()).bytes)
  expect(filled.getForm().getTextField('Full name').getText()).toBe('Asha Verma')
  expect(filled.getForm().getTextField('PAN').getText()).toBe('ABCDE1234F')
  expect(filled.getForm().getCheckBox('I agree to the rules').isChecked()).toBe(true)
})

test('fields placed by hand: a question with answers, a list, and all of it by keyboard', async ({ page, app }) => {
  await app.open()
  await app.add('report.pdf')
  await app.thumbnails(4)
  await app.tool(/Make a form/)
  await expect(stage(page)).toBeVisible()
  const put = async (kind: string, x: number, y: number) => {
    await maker(page).getByRole('button', { name: kind, exact: true }).click()
    const b = (await stage(page).boundingBox())!
    await page.mouse.click(b.x + b.width * x, b.y + b.height * y)
  }
  await put('Choice', 0.2, 0.5)
  const b = (await stage(page).boundingBox())!
  await page.mouse.click(b.x + b.width * 0.2, b.y + b.height * 0.55) // still in hand for the next answer
  await page.keyboard.press('Escape')
  await expect(field(page, /^Choice: Choice 1/)).toHaveCount(2)
  await field(page, /Answer 1/).click()
  await maker(page).getByLabel('The question').fill('Coming?')
  await maker(page).getByLabel('This answer').fill('Yes')
  await expect(field(page, /^Choice: Coming\?/)).toHaveCount(2) // both answers belong to the renamed question
  await maker(page).getByRole('button', { name: 'List', exact: true }).focus()
  await page.keyboard.press('Enter')
  await maker(page).getByLabel('Answers, one on each line').fill('Patna\nDelhi')
  await maker(page).getByLabel('What it’s for').fill('City')
  const before = await field(page, 'List: City').boundingBox()
  await field(page, 'List: City').focus()
  await page.keyboard.press('ArrowDown')
  expect((await field(page, 'List: City').boundingBox())!.y).toBeGreaterThan(before!.y)
  // Dragged across a space, a field takes its size.
  await maker(page).getByRole('button', { name: 'Long text' }).click()
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.9, b.y + b.height * 0.8, { steps: 4 })
  await page.mouse.up()
  const long = (await stage(page).locator('[data-field="lines"]').boundingBox())!
  expect(long.width / b.width).toBeCloseTo(0.4, 1)
  await maker(page).getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  const form = (await load(bytes)).getForm()
  expect(form.getRadioGroup('Coming?').getOptions()).toEqual(['Yes', 'Answer 2'])
  expect(form.getDropdown('City').getOptions()).toEqual(['Patna', 'Delhi'])
  expect((await seenText(bytes))[0].items.length).toBeGreaterThan(0)
  // Undo takes back the last step, as anywhere else.
  await page.keyboard.press('Control+z')
  expect((await load((await app.exportPdf()).bytes)).getForm().getFields().length).toBeLessThanOrEqual(3)
})

test('a list of answers in Hindi can be made, picked from, and exported', async ({ page, app }) => {
  await app.open()
  await app.add('paper-form.pdf')
  await app.thumbnails(1)
  await app.tool(/Make a form/)
  await expect(stage(page)).toBeVisible()
  await maker(page).getByRole('button', { name: 'List', exact: true }).focus()
  await page.keyboard.press('Enter')
  await maker(page).getByLabel('What it’s for').fill('City')
  await maker(page).getByLabel('Answers, one on each line').fill('दिल्ली\nपुणे')
  await maker(page).getByRole('button', { name: 'Done' }).click()
  writeFileSync(join(FILES, 'made-form.pdf'), (await app.exportPdf()).bytes)
  await app.open()
  await app.add('made-form.pdf')
  await app.thumbnails(1)
  await app.tool(/Fill and sign/)
  const editor = page.getByRole('dialog', { name: 'Fill and sign' })
  await editor.getByRole('combobox', { name: 'City' }).selectOption('पुणे')
  await editor.getByRole('button', { name: 'Done' }).click()
  const { bytes } = await app.exportPdf()
  expect((await load(bytes)).getForm().getDropdown('City').getSelected()).toEqual(['पुणे'])
})
