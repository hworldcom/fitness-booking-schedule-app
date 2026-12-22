import { Search } from "lucide-react";

export function DirectorySearchRow({
  id,
  name,
  label,
  placeholder,
  defaultValue,
  maxLength,
  submitLabel,
}: {
  id: string;
  name: string;
  label: string;
  placeholder: string;
  defaultValue: string;
  maxLength: number;
  submitLabel: string;
}) {
  return (
    <div className="directory-search-row">
      <label htmlFor={id} className="directory-search-input">
        <Search size={19} aria-hidden="true" />
        <span className="sr-only">{label}</span>
        <input
          id={id}
          name={name}
          type="search"
          defaultValue={defaultValue}
          placeholder={placeholder}
          maxLength={maxLength}
        />
      </label>
      <button
        className="button dark directory-submit-search"
        type="submit"
        aria-label={submitLabel}
      >
        <Search size={17} aria-hidden="true" /> <span>Search</span>
      </button>
    </div>
  );
}
