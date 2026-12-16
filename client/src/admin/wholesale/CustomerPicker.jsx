import { useEffect, useId, useRef, useState } from "react";
import { formatNpr } from "../../lib.js";
import { PlusIcon } from "../../icons.jsx";
import { useDebouncedValue, useWholesale } from "./shared.jsx";

/**
 * Searchable customer dropdown (phone or name). Keyboard: ↑/↓ to move, Enter to pick.
 * onSelect(customer) for an existing customer; onCreateNew(typedText) to register one.
 */
export default function CustomerPicker({ onSelect, onCreateNew, invalid = false, autoFocus = false }) {
  const { api } = useWholesale();
  const listId = useId();
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const debouncedQuery = useDebouncedValue(query, 200);
  const optionCount = results.length + (onCreateNew ? 1 : 0);

  useEffect(() => {
    if (!isOpen) return undefined;
    const controller = new AbortController();
    setIsLoading(true);

    api(`/api/wholesale/customers/lookup?q=${encodeURIComponent(debouncedQuery.trim())}`, { signal: controller.signal })
      .then((response) => {
        setResults(response.data || []);
        setActiveIndex(0);
      })
      .catch((error) => {
        if (error.name !== "AbortError") setResults([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });

    return () => controller.abort();
  }, [api, debouncedQuery, isOpen]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  function choose(index) {
    if (index < results.length) {
      onSelect(results[index]);
      setIsOpen(false);
    } else if (onCreateNew) {
      onCreateNew(query.trim());
      setIsOpen(false);
    }
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIsOpen(true);
      setActiveIndex((index) => Math.min(optionCount - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter" && isOpen && optionCount > 0) {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Escape" && isOpen) {
      event.stopPropagation();
      setIsOpen(false);
    }
  }

  return (
    <div className="ws-picker">
      <input
        ref={inputRef}
        type="search"
        inputMode="search"
        role="combobox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={isOpen && optionCount ? `${listId}-${activeIndex}` : undefined}
        aria-invalid={invalid ? "true" : undefined}
        placeholder="Search by phone number or name…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIsOpen(true);
        }}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setTimeout(() => setIsOpen(false), 150)}
        onKeyDown={handleKeyDown}
        autoComplete="off"
      />

      {isOpen ? (
        <ul className="ws-picker-list" id={listId} role="listbox">
          {isLoading && results.length === 0 ? <li className="ws-picker-hint">Searching…</li> : null}
          {!isLoading && results.length === 0 && query.trim() ? <li className="ws-picker-hint">No customer matches “{query.trim()}”.</li> : null}

          {results.map((customer, index) => (
            <li
              key={customer.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? "is-active" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
              onMouseEnter={() => setActiveIndex(index)}
            >
              <span className="ws-picker-main">
                <strong>{customer.phone}</strong>
                <span>{customer.businessName ? `${customer.businessName} · ${customer.name}` : customer.name}</span>
              </span>
              {Number(customer.outstanding) > 0 ? (
                <span className="ws-picker-due">{formatNpr(customer.outstanding)} due</span>
              ) : null}
            </li>
          ))}

          {onCreateNew ? (
            <li
              id={`${listId}-${results.length}`}
              role="option"
              aria-selected={activeIndex === results.length}
              className={`ws-picker-create ${activeIndex === results.length ? "is-active" : ""}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(results.length)}
              onMouseEnter={() => setActiveIndex(results.length)}
            >
              <PlusIcon />
              Register new customer{/^\+?[\d\s-]{3,}$/.test(query.trim()) ? ` with ${query.trim()}` : ""}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
