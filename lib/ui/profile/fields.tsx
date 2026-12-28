import type { InputHTMLAttributes, ReactNode } from 'react';
import type { YesNo } from '@/lib/profile/draft';
import { errorText, type DraftForm } from './useDraft';

// 填 profile 的表单里的几种格子。name 是草稿里的路径（"personal.firstName"），也用来找这一格的错误。

const BOX =
  'w-full rounded-md border border-slate-500 bg-white px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 data-[invalid=true]:border-red-700 data-[invalid=true]:bg-red-50';

type Common = { form: DraftForm; name: string; label: string; hint?: ReactNode; required?: boolean };

const idOf = (name: string) => `profile-${name.replaceAll('.', '-')}`;

function Label({ htmlFor, required, children }: { htmlFor: string; required: boolean | undefined; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="block font-medium">
      {children}
      {required && <span aria-hidden="true"> *</span>}
    </label>
  );
}

function ErrorText({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 text-sm text-red-700">
      <span aria-hidden="true">⚠ </span>
      {children}
    </p>
  );
}

/** 提示和错误的 id 都挂到格子上；错误只在有的时候挂 */
function useField({ form, name, label, hint }: Common) {
  const id = idOf(name);
  const raw = form.errorOf(name);
  const error = raw && errorText(raw, label);
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;
  return { id, error, describedBy };
}

export function TextField({
  value,
  onValue,
  list,
  className = '',
  ...rest
}: Common & {
  value: string;
  onValue(value: string): void;
  /** 建议的写法：可以选，也可以自己写 */
  list?: readonly string[];
  className?: string;
} & Pick<InputHTMLAttributes<HTMLInputElement>, 'type' | 'autoComplete' | 'inputMode' | 'spellCheck' | 'placeholder' | 'disabled'>) {
  const { form, name, label, hint, required, ...input } = rest;
  const { id, error, describedBy } = useField(rest);
  return (
    <div className={className}>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {hint}
        </p>
      )}
      <input
        type="text"
        {...input}
        id={id}
        name={name}
        value={value}
        required={required}
        list={list ? `${id}-list` : undefined}
        aria-invalid={error !== undefined && error !== ''}
        aria-describedby={describedBy}
        data-invalid={Boolean(error)}
        className={`${BOX} mt-1`}
        onChange={(e) => onValue(e.target.value)}
        onBlur={() => form.leave(name, label)}
      />
      {list && (
        <datalist id={`${id}-list`}>
          {list.map((option) => (
            <option key={option} value={option} />
          ))}
        </datalist>
      )}
      {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
    </div>
  );
}

export function TextArea({ value, onValue, rows = 3, ...rest }: Common & { value: string; onValue(value: string): void; rows?: number }) {
  const { form, name, label, hint, required } = rest;
  const { id, error, describedBy } = useField(rest);
  return (
    <div>
      <Label htmlFor={id} required={required}>
        {label}
      </Label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {hint}
        </p>
      )}
      <textarea
        id={id}
        name={name}
        value={value}
        rows={rows}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        data-invalid={Boolean(error)}
        className={`${BOX} mt-1 max-h-[24lh] [field-sizing:content]`}
        style={{ minHeight: `calc(${rows}lh + 1rem)` }}
        onChange={(e) => onValue(e.target.value)}
        onBlur={() => form.leave(name, label)}
      />
      {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
    </div>
  );
}

/** 几个选一个，选项都看得见；value 不在选项里就是还没选 */
export function Choice<T extends string | boolean | null>({
  value,
  onValue,
  options,
  ...rest
}: Common & { value: T; onValue(value: T): void; options: readonly (readonly [T, string])[] }) {
  const { form, name, label, hint, required } = rest;
  const { id, error, describedBy } = useField(rest);
  return (
    <fieldset role="radiogroup" aria-required={required} aria-invalid={Boolean(error)} aria-describedby={describedBy}>
      <legend className="font-medium">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </legend>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {hint}
        </p>
      )}
      <div className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
        {options.map(([option, text], i) => (
          <label key={text} className="flex cursor-pointer items-center gap-2 py-1">
            <input
              type="radio"
              name={name}
              checked={value === option}
              data-invalid={Boolean(error) && i === 0}
              className="size-4 accent-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              onChange={() => onValue(option)}
              onBlur={(e) => {
                // 在同一题的几个选项之间移动不算离开
                const next = e.relatedTarget;
                if (!(next instanceof HTMLInputElement) || next.name !== name) form.leave(name, label);
              }}
            />
            {text}
          </label>
        ))}
      </div>
      {error && <ErrorText id={`${id}-error`}>{error}</ErrorText>}
    </fieldset>
  );
}

const YES_NO: readonly (readonly [YesNo, string])[] = [
  [true, 'Yes'],
  [false, 'No'],
];

export function YesNoField(props: Common & { value: YesNo; onValue(value: YesNo): void }) {
  return <Choice {...props} options={YES_NO} />;
}
