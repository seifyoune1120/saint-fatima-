export const EGYPT_COUNTRY_CODE = '+20';
export const EGYPT_MOBILE_PREFIXES = ['010', '011', '012', '015'] as const;

export interface PhoneValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * Validates and normalizes Egyptian mobile numbers across all four operators
 * (010, 011, 012, 015) without assuming the current carrier after number portability.
 * Accepts local (01XXXXXXXXX), national (1XXXXXXXXX with +20), and international (+20 1XXXXXXXXX).
 * Always stores in consistent E.164 international format: +201XXXXXXXXX.
 */
export function validateAndNormalizeEgyptianPhone(
  rawInput: string,
  countryCode: string = EGYPT_COUNTRY_CODE
): PhoneValidationResult {
  const code = (countryCode || EGYPT_COUNTRY_CODE).trim();
  if (code !== '+20') {
    return {
      valid: false,
      normalized: '',
      error: 'Only Egypt (+20) mobile numbers are supported for Class 10 D student accounts.',
    };
  }

  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      error: 'Please enter an Egyptian mobile number (e.g., 01012345678 or +20 1012345678).',
    };
  }

  // Reject alphabetic characters early
  if (/[a-zA-Z]/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number cannot contain letters. Enter digits in 01XXXXXXXXX or +20 1XXXXXXXXX format.',
    };
  }

  // Strip spaces, dashes, parentheses, dots
  const compact = trimmed.replace(/[\s\-().]/g, '');

  let nationalTen = '';

  if (compact.startsWith('+20')) {
    const rest = compact.slice(3);
    // Allow optional leading 0 if user typed +20 01XXXXXXXXX
    nationalTen = rest.startsWith('01') && rest.length === 11 ? rest.slice(1) : rest;
  } else if (compact.startsWith('0020')) {
    const rest = compact.slice(4);
    nationalTen = rest.startsWith('01') && rest.length === 11 ? rest.slice(1) : rest;
  } else if (compact.startsWith('20') && compact.length >= 12) {
    const rest = compact.slice(2);
    nationalTen = rest.startsWith('01') && rest.length === 11 ? rest.slice(1) : rest;
  } else if (compact.startsWith('0')) {
    // Local format 01XXXXXXXXX -> strip leading 0
    if (!compact.startsWith('01')) {
      return {
        valid: false,
        normalized: '',
        error: 'Egyptian mobile numbers in local format must start with 010, 011, 012, or 015.',
      };
    }
    nationalTen = compact.slice(1);
  } else if (compact.startsWith('1')) {
    // National 10-digit format when +20 country selector is used
    nationalTen = compact;
  } else {
    return {
      valid: false,
      normalized: '',
      error: 'Invalid Egyptian mobile format. Use 01XXXXXXXXX or +20 1XXXXXXXXX starting with 010, 011, 012, or 015.',
    };
  }

  if (!/^\d+$/.test(nationalTen)) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number may only contain digits and standard formatting characters.',
    };
  }

  if (nationalTen.length !== 10) {
    return {
      valid: false,
      normalized: '',
      error: `Egyptian mobile numbers require 11 local digits (01XXXXXXXXX) or 10 digits after +20. You entered ${nationalTen.length} digits after +20.`,
    };
  }

  if (!/^(10|11|12|15)\d{8}$/.test(nationalTen)) {
    return {
      valid: false,
      normalized: '',
      error: 'Unsupported mobile prefix. Egyptian mobile numbers must begin with 010, 011, 012, or 015 (or +20 10/11/12/15).',
    };
  }

  return {
    valid: true,
    normalized: `+20${nationalTen}`,
  };
}

/**
 * Splits a stored international phone (+201XXXXXXXXX) for display alongside the +20 selector.
 */
export function getPhoneInputDisplayValue(storedPhone: string): string {
  const s = String(storedPhone || '').trim();
  if (!s) return '';
  if (s.startsWith('+20')) {
    return `0${s.slice(3)}`;
  }
  return s;
}

export function formatEgyptianPhoneReadable(storedPhone: string): string {
  const res = validateAndNormalizeEgyptianPhone(storedPhone, '+20');
  if (!res.valid) return storedPhone;
  const ten = res.normalized.slice(3); // 1XXXXXXXXX
  return `+20 ${ten.slice(0, 3)} ${ten.slice(3, 6)} ${ten.slice(6)}`;
}

export function formatStudentNumberLabel(studentNumber: string | null | undefined): string {
  const clean = typeof studentNumber === 'string' ? studentNumber.trim() : '';
  return clean ? `#${clean}` : 'Pending Student Number';
}

export function formatStudentNumberText(studentNumber: string | null | undefined): string {
  const clean = typeof studentNumber === 'string' ? studentNumber.trim() : '';
  return clean ? `Student No. ${clean}` : 'Pending Student Number';
}

export function isAdminRole(role: string | undefined | null): boolean {
  return role === 'admin' || role === 'super_admin';
}

export function isSuperAdminRole(role: string | undefined | null): boolean {
  return role === 'super_admin';
}

export function formatRoleLabel(role: string | undefined | null): string {
  if (role === 'super_admin') return 'Super Administrator';
  if (role === 'admin') return 'Class Administrator';
  return 'Regular Student';
}

