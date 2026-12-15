export function whatsappLink(value: string) {
  const input = value.trim()
  if (!/^\+?[\d\s().-]+$/.test(input)) return null
  let number = input.replace(/\D/g, '')
  if (!input.startsWith('+') && number.startsWith('08')) number = '62' + number.slice(1)
  else if (!input.startsWith('+') && number.startsWith('8')) number = '62' + number
  return /^[1-9]\d{7,14}$/.test(number) ? 'https://wa.me/' + number : null
}
