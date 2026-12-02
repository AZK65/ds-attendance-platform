export class TheoryCreditError extends Error {
  status: number
  code: string

  constructor(status: number, code: string, message?: string) {
    super(message || code)
    this.name = 'TheoryCreditError'
    this.status = status
    this.code = code
  }
}
