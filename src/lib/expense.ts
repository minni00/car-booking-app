import type { Booking, ExpenseKind, ExpenseLog, FuelPay } from '../types'

export const EXPENSE_KIND_LABEL: Record<ExpenseKind, string> = { toll: 'ทางด่วน', parking: 'ที่จอดรถ', other: 'อื่น ๆ' }

export const expensesOf = (b: Booking): ExpenseLog[] => b.expenses ?? []
export const sumExpenses = (logs: ExpenseLog[], filter?: { kind?: ExpenseKind; method?: FuelPay }) =>
  logs.filter((e) => (!filter?.kind || e.kind === filter.kind) && (!filter?.method || e.method === filter.method)).reduce((s, e) => s + e.amount, 0)
export const expenseTotal = (b: Booking, filter?: { kind?: ExpenseKind; method?: FuelPay }) => sumExpenses(expensesOf(b), filter)
