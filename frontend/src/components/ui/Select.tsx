import { useId, type SelectHTMLAttributes } from 'react';
import './Input.css';

interface Option {
  label: string;
  value: string | number;
  /** Options with a group are shown under that heading (in the order the groups first appear). */
  group?: string;
}

function renderOptions(options: Option[]) {
  const loose = options.filter((o) => !o.group);
  const groups = [...new Set(options.filter((o) => o.group).map((o) => o.group as string))];
  const item = (option: Option) => <option key={option.value} value={option.value}>{option.label}</option>;
  return <>
    {loose.map(item)}
    {groups.map((group) => <optgroup key={group} label={group}>{options.filter((o) => o.group === group).map(item)}</optgroup>)}
  </>;
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: Option[];
  error?: string;
  fieldKey?: string;
}

export function Select({
  label,
  options,
  error,
  fieldKey,
  id,
  className = '',
  ...props
}: SelectProps) {
  const autoId = useId();
  const selectId = id || `${props.name || label.toLowerCase().replace(/\s+/g, '-')}-${autoId.replace(/:/g, '')}`;

  return (
    <label className={`ui-field ${error ? 'ui-field--error' : ''} ${className}`} htmlFor={selectId}>
      <span className="ui-field__label">{label}</span>
      <select
        id={selectId}
        className="ui-field__input"
        data-field={fieldKey || props.name || selectId}
        aria-invalid={Boolean(error)}
        {...props}
      >
        {renderOptions(options)}
      </select>
      {error ? <span className="ui-field__error">{error}</span> : null}
    </label>
  );
}
