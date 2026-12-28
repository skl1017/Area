import { describe, expect, it } from 'vitest'
import { templateFileName } from '@/lib/download'

describe('templateFileName', () => {
  it.each([
    ['Été : issues → Discord', 'ete-issues-discord.area.json'],
    ['../../etc/passwd', 'etc-passwd.area.json'],
    ['日報', '日報.area.json'],
    ['→ !', 'workflow.area.json'],
  ])('names the file of %s', (name, expected) => {
    expect(templateFileName(name)).toBe(expected)
  })
})
