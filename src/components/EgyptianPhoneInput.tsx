import React, { useMemo } from 'react';
import { Phone } from 'lucide-react';
import {
  EGYPT_COUNTRY_CODE,
  validateAndNormalizeEgyptianPhone,
} from '../lib/phone';

interface EgyptianPhoneInputProps {
  id?: string;
  label?: string;
  countryCode: string;
  onCountryCodeChange: (code: string) => void;
  value: string;
  onChange: (val: string) => void;
  required?: boolean;
  showValidationHint?: boolean;
  compact?: boolean;
}

export const EgyptianPhoneInput: React.FC<EgyptianPhoneInputProps> = ({
  id,
  label = 'Egyptian Mobile Number (Private)',
  countryCode,
  onCountryCodeChange,
  value,
  onChange,
  required = true,
  showValidationHint = true,
  compact = false,
}) => {
  const validation = useMemo(() => {
    if (!value.trim()) return null;
    return validateAndNormalizeEgyptianPhone(value, countryCode);
  }, [value, countryCode]);

  const hasError = validation !== null && !validation.valid;

  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[var(--text-main)]">
          {label}
          {required ? ' *' : ''}
        </label>
      )}
      <div className="flex flex-col sm:flex-row items-stretch gap-2">
        <select
          aria-label="Country dialing code"
          value={countryCode}
          onChange={(e) => onCountryCodeChange(e.target.value)}
          className={`sm:w-36 px-3 ${compact ? 'py-2 text-xs' : 'py-2.5 text-sm'} rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)] font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)] shrink-0`}
        >
          <option value={EGYPT_COUNTRY_CODE}>Egypt (+20)</option>
        </select>
        <div className="relative flex-1 min-w-0">
          <Phone className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id={id}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required={required}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="010 / 011 / 012 / 015 or +20 1XXXXXXXXX"
            className={`w-full pl-9 pr-3 ${compact ? 'py-2 text-xs' : 'py-2.5 text-sm'} tabular-nums rounded-xl border bg-[var(--bg-input)] text-[var(--text-main)] focus:outline-none focus:ring-2 ${
              hasError
                ? 'border-red-400 dark:border-red-700 focus:ring-red-500'
                : 'border-[var(--border-color)] focus:ring-[var(--accent-primary)]'
            }`}
          />
        </div>
      </div>

      {hasError ? (
        <p className="text-[11px] text-red-600 dark:text-red-400 leading-snug">
          {validation.error}
        </p>
      ) : (
        showValidationHint && (
          <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
            Supports 010, 011, 012, and 015 in local (<span className="font-mono">01XXXXXXXXX</span>) or international (<span className="font-mono">+20 1XXXXXXXXX</span>) format.
            {validation?.valid && (
              <span className="ml-1.5 font-mono text-emerald-700 dark:text-emerald-400">
                Normalized: {validation.normalized}
              </span>
            )}
          </p>
        )
      )}
    </div>
  );
};
