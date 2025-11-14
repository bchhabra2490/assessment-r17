const PaymentMessages = require('@app/messages/payment');

const SUPPORTED_CURRENCIES = ['NGN', 'USD', 'GBP', 'GHS'];

const STATUS_CODES = {
  SUCCESS: 'AP00',
  INVALID_AMOUNT: 'AM01',
  CURRENCY_MISMATCH: 'CU01',
  UNSUPPORTED_CURRENCY: 'CU02',
  INSUFFICIENT_FUNDS: 'AC01',
  SAME_ACCOUNT_ERROR: 'AC02',
  ACCOUNT_NOT_FOUND: 'AC03',
  INVALID_ACCOUNT_ID: 'AC04',
  INVALID_DATE_FORMAT: 'DT01',
  MISSING_KEYWORD: 'SY01',
  INVALID_KEYWORD_ORDER: 'SY02',
  MALFORMED_INSTRUCTION: 'SY03',
  TRANSACTION_SUCCESSFUL: 'AP00',
  TRANSACTION_PENDING: 'AP02',
};

function normalizeWhitespace(str) {
  let result = '';
  let lastWasSpace = false;

  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    const isWhitespace = char === ' ';

    if (isWhitespace) {
      if (!lastWasSpace) {
        result += ' ';
        lastWasSpace = true;
      }
    } else {
      result += char;
      lastWasSpace = false;
    }
  }

  return result.trim();
}

function findKeyword(instruction, keyword, startIndex = 0) {
  const upperInstruction = instruction.toUpperCase();
  const upperKeyword = keyword.toUpperCase();

  const index = upperInstruction.indexOf(upperKeyword, startIndex);

  if (index === -1) {
    return -1;
  }

  const before = index > 0 ? instruction[index - 1] : ' ';
  const after =
    index + keyword.length < instruction.length ? instruction[index + keyword.length] : ' ';

  if (before !== ' ' || after !== ' ') {
    return -1;
  }

  return index;
}

function extractValue(instruction, start, end) {
  if (start < 0 || end < 0 || start >= end) return null;

  return instruction.substring(start, end).trim();
}

function isSupportedCurrency(currency) {
  const upperCurrency = currency.toUpperCase();
  return SUPPORTED_CURRENCIES.includes(upperCurrency);
}

function isValidAccountId(accountId) {
  if (!accountId || accountId.length === 0) return false;

  for (let i = 0; i < accountId.length; i++) {
    const char = accountId[i];
    const isLetter = (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');
    const isDigit = char >= '0' && char <= '9';
    const isAllowed = char === '-' || char === '.' || char === '@';

    if (!isLetter && !isDigit && !isAllowed) {
      return false;
    }
  }

  return true;
}

function isValidDate(dateStr) {
  if (!dateStr || dateStr.length !== 10) return false;

  if (dateStr[4] !== '-' || dateStr[7] !== '-') return false;

  const year = dateStr.substring(0, 4);
  const month = dateStr.substring(5, 7);
  const day = dateStr.substring(8, 10);

  // Check all are digits
  for (let i = 0; i < 10; i++) {
    if (i !== 4 && i !== 7) {
      if (dateStr[i] < '0' || dateStr[i] > '9') return false;
    }
  }

  const yearNum = parseInt(year, 10);
  const monthNum = parseInt(month, 10);
  const dayNum = parseInt(day, 10);

  if (Number.isNaN(yearNum) || Number.isNaN(monthNum) || Number.isNaN(dayNum)) return false;
  if (monthNum < 1 || monthNum > 12) return false;
  if (dayNum < 1 || dayNum > 31) return false;

  // Basic validation - could be more strict
  return true;
}

function parseDate(dateStr) {
  const year = parseInt(dateStr.substring(0, 4), 10);
  const month = parseInt(dateStr.substring(5, 7), 10) - 1; // Month is 0-indexed
  const day = parseInt(dateStr.substring(8, 10), 10);

  return new Date(Date.UTC(year, month, day));
}

function findAccount(accounts, accountId) {
  return accounts.find((acc) => acc.id === accountId);
}

function parseDebitInstruction(instruction) {
  const debitIndex = findKeyword(instruction, 'DEBIT', 0);
  if (debitIndex !== 0) return null;

  const fromIndex = findKeyword(instruction, 'FROM', debitIndex);
  if (fromIndex === -1) return null;

  const accountAfterFromIndex = findKeyword(instruction, 'ACCOUNT', fromIndex);
  if (accountAfterFromIndex === -1) return null;

  const forIndex = findKeyword(instruction, 'FOR', accountAfterFromIndex);
  if (forIndex === -1) return null;

  const creditIndex = findKeyword(instruction, 'CREDIT', forIndex);
  if (creditIndex === -1) return null;

  const toIndex = findKeyword(instruction, 'TO', creditIndex);
  if (toIndex === -1) return null;

  const accountAfterToIndex = findKeyword(instruction, 'ACCOUNT', toIndex);
  if (accountAfterToIndex === -1) return null;

  const amountCurrencyPart = extractValue(instruction, debitIndex + 5, fromIndex);
  if (!amountCurrencyPart) return null;

  const parts = amountCurrencyPart.split(' ');
  if (parts.length < 2) return null;

  const amountStr = parts[0];
  const currencyStr = parts.slice(1).join(' ').trim();

  if (Number.isNaN(parseFloat(amountStr))) return null;

  const debitAccountPart = extractValue(instruction, accountAfterFromIndex + 7, forIndex);
  if (!debitAccountPart || !isValidAccountId(debitAccountPart)) return null;

  // Extract credit account (between ACCOUNT and end, or before ON)
  const onIndex = findKeyword(instruction, 'ON', accountAfterToIndex);
  const creditAccountEnd = onIndex !== -1 ? onIndex : instruction.length;
  const creditAccountPart = extractValue(instruction, accountAfterToIndex + 7, creditAccountEnd);
  if (!creditAccountPart || !isValidAccountId(creditAccountPart)) return null;

  // Extract date if ON is present
  let executeBy = null;
  if (onIndex !== -1) {
    const datePart = extractValue(instruction, onIndex + 2, instruction.length);
    if (!datePart || !isValidDate(datePart)) return null;
    executeBy = datePart;
  }

  return {
    type: 'DEBIT',
    amount: parseFloat(amountStr),
    currency: currencyStr.toUpperCase(),
    debit_account: debitAccountPart,
    credit_account: creditAccountPart,
    execute_by: executeBy,
  };
}

function parseCreditInstruction(instruction) {
  const creditIndex = findKeyword(instruction, 'CREDIT', 0);
  if (creditIndex !== 0) return null;

  const toIndex = findKeyword(instruction, 'TO', creditIndex);
  if (toIndex === -1) return null;

  const accountAfterToIndex = findKeyword(instruction, 'ACCOUNT', toIndex);
  if (accountAfterToIndex === -1) return null;

  const forIndex = findKeyword(instruction, 'FOR', accountAfterToIndex);
  if (forIndex === -1) return null;

  const debitIndex = findKeyword(instruction, 'DEBIT', forIndex);
  if (debitIndex === -1) return null;

  const fromIndex = findKeyword(instruction, 'FROM', debitIndex);
  if (fromIndex === -1) return null;

  const accountAfterFromIndex = findKeyword(instruction, 'ACCOUNT', fromIndex);
  if (accountAfterFromIndex === -1) return null;

  const amountCurrencyPart = extractValue(instruction, creditIndex + 6, toIndex);
  if (!amountCurrencyPart) return null;

  const parts = amountCurrencyPart.split(' ');
  if (parts.length < 2) return null;

  const amountStr = parts[0];
  const currencyStr = parts.slice(1).join(' ').trim();

  if (Number.isNaN(parseFloat(amountStr))) return null;

  const creditAccountPart = extractValue(instruction, accountAfterToIndex + 7, forIndex);
  if (!creditAccountPart || !isValidAccountId(creditAccountPart)) return null;

  const onIndex = findKeyword(instruction, 'ON', accountAfterFromIndex);
  const debitAccountEnd = onIndex !== -1 ? onIndex : instruction.length;
  const debitAccountPart = extractValue(instruction, accountAfterFromIndex + 7, debitAccountEnd);
  if (!debitAccountPart || !isValidAccountId(debitAccountPart)) return null;

  let executeBy = null;
  if (onIndex !== -1) {
    const datePart = extractValue(instruction, onIndex + 2, instruction.length);
    if (!datePart || !isValidDate(datePart)) return null;
    executeBy = datePart;
  }

  return {
    type: 'CREDIT',
    amount: parseFloat(amountStr),
    currency: currencyStr.toUpperCase(),
    debit_account: debitAccountPart,
    credit_account: creditAccountPart,
    execute_by: executeBy,
  };
}

function validateInstruction(parsed, accounts) {
  if (!parsed) {
    return {
      valid: false,
      status_code: STATUS_CODES.MALFORMED_INSTRUCTION,
      status_reason: PaymentMessages.MALFORMED_INSTRUCTION,
    };
  }

  if (parsed.amount <= 0) {
    return {
      valid: false,
      status_code: STATUS_CODES.INVALID_AMOUNT,
      status_reason: PaymentMessages.INVALID_AMOUNT,
    };
  }

  if (parseInt(parsed.amount, 10) !== parsed.amount) {
    return {
      valid: false,
      status_code: STATUS_CODES.INVALID_AMOUNT,
      status_reason: 'Amount must be a positive integer (no decimals)',
    };
  }

  if (!isSupportedCurrency(parsed.currency)) {
    return {
      valid: false,
      status_code: STATUS_CODES.UNSUPPORTED_CURRENCY,
      status_reason: PaymentMessages.UNSUPPORTED_CURRENCY,
    };
  }

  const debitAccount = findAccount(accounts, parsed.debit_account);
  const creditAccount = findAccount(accounts, parsed.credit_account);

  if (!debitAccount) {
    return {
      valid: false,
      status_code: STATUS_CODES.ACCOUNT_NOT_FOUND,
      status_reason: `${PaymentMessages.ACCOUNT_NOT_FOUND}: ${parsed.debit_account}`,
    };
  }

  if (!creditAccount) {
    return {
      valid: false,
      status_code: STATUS_CODES.ACCOUNT_NOT_FOUND,
      status_reason: `${PaymentMessages.ACCOUNT_NOT_FOUND}: ${parsed.credit_account}`,
    };
  }

  if (parsed.debit_account === parsed.credit_account) {
    return {
      valid: false,
      status_code: STATUS_CODES.SAME_ACCOUNT_ERROR,
      status_reason: PaymentMessages.SAME_ACCOUNT_ERROR,
    };
  }

  if (debitAccount.currency !== parsed.currency || creditAccount.currency !== parsed.currency) {
    return {
      valid: false,
      status_code: STATUS_CODES.CURRENCY_MISMATCH,
      status_reason: PaymentMessages.CURRENCY_MISMATCH,
    };
  }

  return { valid: true };
}

function parseInstruction(instruction) {
  if (!instruction || typeof instruction !== 'string') {
    return null;
  }

  const normalized = normalizeWhitespace(instruction.trim());

  if (normalized.length === 0) {
    return null;
  }

  const debitResult = parseDebitInstruction(normalized);
  if (debitResult) return debitResult;

  const creditResult = parseCreditInstruction(normalized);
  if (creditResult) return creditResult;

  return null;
}

function getCurrentUTCDate() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function compareDates(date1, date2) {
  const d1 = new Date(Date.UTC(date1.getUTCFullYear(), date1.getUTCMonth(), date1.getUTCDate()));
  const d2 = new Date(Date.UTC(date2.getUTCFullYear(), date2.getUTCMonth(), date2.getUTCDate()));

  if (d1 < d2) return -1;
  if (d1 > d2) return 1;
  return 0;
}

function executeTransaction(parsed, accounts) {
  const updatedAccounts = accounts.map((acc) => ({
    ...acc,
    balance_before: acc.balance,
  }));

  const debitAccount = updatedAccounts.find((acc) => acc.id === parsed.debit_account);
  const creditAccount = updatedAccounts.find((acc) => acc.id === parsed.credit_account);

  debitAccount.balance -= parsed.amount;
  creditAccount.balance += parsed.amount;

  return updatedAccounts;
}

async function processPaymentInstruction(serviceData) {
  const { accounts = [], instruction } = serviceData;

  const parsed = parseInstruction(instruction);

  if (!parsed) {
    return {
      type: null,
      amount: null,
      currency: null,
      debit_account: null,
      credit_account: null,
      execute_by: null,
      status: 'failed',
      status_reason: PaymentMessages.MALFORMED_INSTRUCTION,
      status_code: STATUS_CODES.MALFORMED_INSTRUCTION,
      accounts: [],
    };
  }

  const validation = validateInstruction(parsed, accounts);

  if (!validation.valid) {
    // Return accounts with unchanged balances
    const accountsWithBefore = accounts.map((acc) => ({
      ...acc,
      balance_before: acc.balance,
    }));

    return {
      type: parsed.type,
      amount: parsed.amount,
      currency: parsed.currency,
      debit_account: parsed.debit_account,
      credit_account: parsed.credit_account,
      execute_by: parsed.execute_by,
      status: 'failed',
      status_reason: validation.status_reason,
      status_code: validation.status_code,
      accounts: accountsWithBefore,
    };
  }

  const debitAccount = findAccount(accounts, parsed.debit_account);
  let shouldExecute = false;
  let status = 'successful';
  let statusCode = STATUS_CODES.SUCCESS;
  let statusReason = PaymentMessages.TRANSACTION_SUCCESSFUL;

  if (parsed.execute_by) {
    // Validate date format was already checked in parsing
    const executeDate = parseDate(parsed.execute_by);
    const currentDate = getCurrentUTCDate();
    const dateComparison = compareDates(executeDate, currentDate);

    if (dateComparison <= 0) {
      // Date is today or in the past - execute immediately
      shouldExecute = true;
      // Check balance for immediate execution
      if (debitAccount.balance < parsed.amount) {
        const accountsWithBefore = accounts.map((acc) => ({
          ...acc,
          balance_before: acc.balance,
        }));

        return {
          type: parsed.type,
          amount: parsed.amount,
          currency: parsed.currency,
          debit_account: parsed.debit_account,
          credit_account: parsed.credit_account,
          execute_by: parsed.execute_by,
          status: 'failed',
          status_reason: PaymentMessages.INSUFFICIENT_FUNDS,
          status_code: STATUS_CODES.INSUFFICIENT_FUNDS,
          accounts: accountsWithBefore,
        };
      }
    } else {
      // Date is in the future - mark as pending
      status = 'pending';
      statusCode = STATUS_CODES.PENDING;
      statusReason = PaymentMessages.TRANSACTION_PENDING;
    }
  } else {
    // No date specified - execute immediately
    shouldExecute = true;
    // Check balance
    if (debitAccount.balance < parsed.amount) {
      const accountsWithBefore = accounts.map((acc) => ({
        ...acc,
        balance_before: acc.balance,
      }));

      return {
        type: parsed.type,
        amount: parsed.amount,
        currency: parsed.currency,
        debit_account: parsed.debit_account,
        credit_account: parsed.credit_account,
        execute_by: parsed.execute_by,
        status: 'failed',
        status_reason: PaymentMessages.INSUFFICIENT_FUNDS,
        status_code: STATUS_CODES.INSUFFICIENT_FUNDS,
        accounts: accountsWithBefore,
      };
    }
  }

  let updatedAccounts;
  if (shouldExecute) {
    updatedAccounts = executeTransaction(parsed, accounts);
  } else {
    // Pending transaction - don't modify balances
    updatedAccounts = accounts.map((acc) => ({
      ...acc,
      balance_before: acc.balance,
    }));
  }

  return {
    type: parsed.type,
    amount: parsed.amount,
    currency: parsed.currency,
    debit_account: parsed.debit_account,
    credit_account: parsed.credit_account,
    execute_by: parsed.execute_by,
    status,
    status_reason: statusReason,
    status_code: statusCode,
    accounts: updatedAccounts,
  };
}

module.exports = processPaymentInstruction;
