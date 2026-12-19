// 测试页共用的组件，结构照 Greenhouse 新版 job-boards：react-select 用 classNamePrefix="select"，
// label 的 id 是 "<id>-label"，必填星号 aria-hidden。
import { useEffect, useRef, useState } from 'react';
import Select from 'react-select';

export type Option = { value: string; label: string };
export const opts = (...labels: string[]): Option[] => labels.map((label, i) => ({ value: String(i + 1), label }));

export const YES_NO = opts('Yes', 'No');
export const GENDER = opts('Decline To Self Identify', 'Female', 'Male');
export const CITIES = opts(
  'San Francisco, California, United States',
  'South San Francisco, California, United States',
  'San Jose, California, United States',
  'Mountain View, California, United States',
);

export type State = Record<string, string | boolean | null>;

export function Label({ id, text, required = false }: { id: string; text: string; required?: boolean }) {
  return (
    <label id={`${id}-label`} htmlFor={id}>
      {text}
      {required && <span aria-hidden="true">*</span>}
    </label>
  );
}

export function ReactSelectField(props: {
  id: string;
  text: string;
  options: Option[];
  onChange: (v: string | null) => void;
  /** 选中后框里显示的文字（Greenhouse 的电话国家只显示 "+1"） */
  shownValue?: (label: string) => string;
}) {
  const { shownValue } = props;
  return (
    <div className="select__container">
      <Label id={props.id} text={props.text} required />
      <Select
        inputId={props.id}
        instanceId={props.id}
        classNamePrefix="select"
        aria-labelledby={`${props.id}-label`}
        options={props.options}
        onChange={(o) => props.onChange(o?.label ?? null)}
        {...(shownValue
          ? { formatOptionLabel: (o: Option, meta: { context: string }) => (meta.context === 'value' ? shownValue(o.label) : o.label) }
          : {})}
      />
    </div>
  );
}

/**
 * 模拟 Greenhouse 的城市框：输入后先等 400 ms（防抖，这段时间菜单显示 "No options"），
 * 再“联网”加载 300 ms，然后才出结果
 */
export function LocationField({
  id = 'location',
  text = 'Location (City)',
  onChange,
}: {
  id?: string;
  text?: string;
  onChange: (v: string | null) => void;
}) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<Option[]>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const search = (query: string) => {
    timers.current.forEach(clearTimeout);
    setResults([]);
    if (!query) return;
    timers.current = [
      setTimeout(() => setLoading(true), 400),
      setTimeout(() => {
        setLoading(false);
        setResults(CITIES.filter((c) => c.label.toLowerCase().includes(query.toLowerCase())));
      }, 700),
    ];
  };

  return (
    <div className="select__container">
      <Label id={id} text={text} required />
      <Select
        inputId={id}
        instanceId={id}
        classNamePrefix="select"
        aria-labelledby={`${id}-label`}
        inputValue={input}
        onInputChange={(value, meta) => {
          if (meta.action === 'input-change') {
            setInput(value);
            search(value);
          } else if (meta.action === 'menu-close' || meta.action === 'set-value') {
            setInput('');
          }
        }}
        isLoading={loading}
        options={results}
        filterOption={null}
        onChange={(o) => onChange(o?.label ?? null)}
      />
    </div>
  );
}
