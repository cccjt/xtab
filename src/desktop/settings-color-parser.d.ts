export class SettingsColorParser {
  constructor(value: string)
  isValid: boolean
  toHsv(): { h: number; s: number; v: number; a: number }
  toHexString(): string
}
