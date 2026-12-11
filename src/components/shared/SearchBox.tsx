import { useEffect, useRef, useState } from 'react';
import { Input } from 'antd';
import type { CSSProperties } from 'react';

type SearchBoxProps = {
  placeholder?: string;
  style?: CSSProperties;
  /** Called with the trimmed text: after a pause in typing, on Enter, on the Search button and on clear. */
  onSearch: (value: string) => void;
  /** Pause in typing before searching, in ms. */
  delay?: number;
};

/**
 * Search input that searches as you type (debounced) and also has a visible Search button.
 * The same text is never sent twice in a row, so Enter right after the debounce fired does nothing.
 */
export default function SearchBox({ placeholder, style, onSearch, delay = 400 }: SearchBoxProps) {
  const [text, setText] = useState('');
  const lastSent = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  const send = (value: string, force = false) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = value.trim();
    if (!force && next === lastSent.current) return;
    lastSent.current = next;
    onSearchRef.current(next);
  };

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return (
    <Input.Search
      allowClear
      enterButton="Search"
      placeholder={placeholder}
      style={style}
      value={text}
      onChange={(event) => {
        const value = event.target.value;
        setText(value);
        if (timer.current) clearTimeout(timer.current);
        // Clearing (× button or deleting everything) searches straight away
        if (!value) {
          send('');
          return;
        }
        timer.current = setTimeout(() => send(value), delay);
      }}
      // Enter / Search button: always search, even for the same text (acts as a refresh)
      onSearch={(value) => send(value || '', true)}
    />
  );
}
