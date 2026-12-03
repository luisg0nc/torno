// How the Parameters panel looks, after torno's `card-params.css`: a ledger with one line of a fixed grid for each field.
// The window loads no stylesheet of a toolkit's, so each mount brings these in a `<style>`.

export const CSS = `
.torno-params {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--ink);
  font-family: var(--font-ui);
}
.torno-params p {
  margin: 0;
}
.torno-params-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.torno-params-rows {
  display: flex;
  flex-direction: column;
}
/* A hairline between two rows that show. */
.torno-param:not([hidden]) ~ .torno-param:not([hidden]) {
  border-top: 1px solid var(--line);
}

/* The panel takes the keys when it is pressed, with no ring of its own. */
.torno-params:focus {
  outline: none;
}
.torno-params-top {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.torno-params-top:empty {
  display: none;
}
.torno-params-slot {
  display: contents;
}
.torno-params-find {
  position: relative;
  display: flex;
  align-items: center;
}
.torno-params .torno-params-find > input {
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 24px 0 9px;
  font-size: 12px;
}
.torno-params-find > kbd {
  position: absolute;
  right: 8px;
  color: var(--muted);
  font: 400 10px var(--font-mono);
  pointer-events: none;
}
/* Four counts that are the filters, each a number over its word. */
.torno-params-tally {
  display: grid;
  grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr) minmax(0, 0.8fr) minmax(0, 1.3fr);
  gap: 2px;
}
.torno-params .torno-params-count {
  flex-direction: column;
  align-items: flex-start;
  gap: 0;
  height: auto;
  min-width: 0;
  padding: 3px 6px 4px;
  border-radius: var(--radius-control);
  line-height: 1.25;
}
.torno-params-count b {
  font: 500 12.5px var(--font-mono);
}
.torno-params-count span {
  max-width: 100%;
  overflow: hidden;
  font-size: 11px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.torno-params-count[data-filter='assumed']:not([aria-pressed='true']) b {
  color: var(--warn);
}
.torno-params-band {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding: 6px 8px;
  border-radius: var(--radius-control);
  background: var(--accent-soft);
  color: var(--ink);
  font-size: 12px;
}
.torno-params-band b {
  flex: 1 1 8em;
}

/* The line: name, source word, value. Its shape is the same for every row, whatever they say. */
.torno-param-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 50px 66px;
  align-items: center;
  column-gap: 7px;
  min-height: 27px;
}
.torno-param-name {
  overflow: hidden;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  text-align: left;
  font: 500 11px var(--font-mono);
  letter-spacing: -0.035em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.torno-param-doc {
  display: none;
}
.torno-param-source {
  min-height: 1.4em;
  overflow: hidden;
  color: var(--muted);
  font: 400 9.5px var(--font-mono);
  letter-spacing: -0.03em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.torno-param[data-assumed] .torno-param-source {
  color: var(--warn);
}
/* The value: the one place it is said, and the field another is tried in. One compact box, the unit inside it. */
.torno-param-value {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  box-sizing: border-box;
  height: 21px;
  min-width: 0;
  overflow: hidden;
  font: 400 10.5px var(--font-mono);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
  white-space: nowrap;
}
.torno-param-field {
  border: 1px solid var(--line-2);
  border-radius: calc(var(--radius-control) / 2);
  background: var(--raised);
}
/* Assumed is drawn, not only said: the word in the warn colour, and a dashed edge. */
.torno-param[data-assumed] .torno-param-field {
  border-style: dashed;
  border-color: var(--muted);
}
/* The ring stands on the box, inside its edge: the panel clips what is outside. */
.torno-param-field:focus-within {
  outline: 2px solid var(--ink);
  outline-offset: -1px;
}
.torno-params .torno-param-value > .molda-field,
.torno-params .torno-param-value > .molda-button {
  flex: 1;
  width: 0;
  min-width: 0;
  height: 100%;
  padding: 0 2px;
  border: 0;
  border-radius: 0;
  font: inherit;
}
/* The box's own fill shows through; a flag that is on keeps the kit's fill for a button held down. */
.torno-params .torno-param-value > .molda-field,
.torno-params .torno-param-value > .molda-button:not([aria-pressed='true']) {
  background: transparent;
}
.torno-params .torno-param-value > .molda-field:focus-visible,
.torno-params .torno-param-value > .molda-button:focus-visible {
  outline: none;
}
.torno-params .torno-param-value > input {
  text-align: right;
  appearance: textfield;
}
.torno-params .torno-param-value > input::-webkit-inner-spin-button,
.torno-params .torno-param-value > input::-webkit-outer-spin-button {
  margin: 0;
  appearance: none;
}
.torno-params .torno-param-value > select {
  appearance: none;
  cursor: pointer;
}
.torno-param-unit {
  flex: none;
  max-width: 55%;
  overflow: hidden;
  margin: 0 3px 0 1px;
  color: var(--muted);
  font-size: 9px;
  text-overflow: ellipsis;
  cursor: text;
}
/* A degree or per cent sign alone is small: it is drawn at the size of its number, and against it. */
.torno-param-unit[data-tight] {
  margin-left: 0;
  font-size: inherit;
}
/* A value that cannot be tried: the same box with no edge. One worked out in the model begins with =. */
.torno-param-text {
  min-width: 0;
  overflow: hidden;
  padding: 0 4px;
  color: var(--muted);
  text-overflow: ellipsis;
}
.torno-param-worked {
  background: var(--sunk);
  border-radius: calc(var(--radius-control) / 2);
}
.torno-param-equals {
  margin-right: auto;
  padding-left: 5px;
  color: var(--muted);
}
.torno-param-worked .torno-param-text {
  padding-right: 3px;
}

/* Narrow: the source and the value give up a little, so that a long name still reads. */
@container (max-width: 270px) {
  .torno-param-line {
    grid-template-columns: minmax(0, 1fr) 46px 60px;
    column-gap: 4px;
  }
  .torno-param-name {
    font-size: 10.5px;
  }
  .torno-param-source {
    font-size: 9px;
    letter-spacing: -0.05em;
  }
  .torno-param-value {
    font-size: 10px;
  }
  .torno-param-unit {
    font-size: 8.5px;
  }
}
/* The least the column can be, narrower than torno's own panel ever was: the line keeps its shape, with a source word
   that is mostly cut (it says itself whole on a rest). */
@container (max-width: 150px) {
  .torno-param-line {
    grid-template-columns: minmax(0, 1fr) 28px 52px;
    column-gap: 3px;
  }
  .torno-param-value {
    font-size: 9.5px;
  }
  .torno-param-unit {
    margin-right: 2px;
    font-size: 8px;
  }
  .torno-params-tally {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}

/* Wide: the comment fills the room between the name and the source. */
@container (min-width: 360px) {
  .torno-param-line {
    grid-template-columns: fit-content(150px) minmax(0, 1fr) 50px 66px;
  }
  .torno-param-doc {
    display: block;
    min-height: 1.4em;
    overflow: hidden;
    color: var(--muted);
    font-size: 11.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

/* Tried: the name and the field filled, and the field's edge in ink. */
.torno-param[data-tried] .torno-param-name {
  background: var(--accent-soft);
  color: var(--ink);
}
.torno-param[data-tried] .torno-param-field {
  border: 1.5px solid var(--ink);
  background: var(--accent-soft);
}

/* Open: while the value is tried, or the field or the slider has the keys. */
.torno-param[data-open] {
  padding-bottom: 8px;
}
.torno-param-open {
  display: grid;
  gap: 7px;
  padding-top: 3px;
}
.torno-param-said {
  font-size: 12px;
  line-height: 1.42;
  overflow-wrap: anywhere;
}
.torno-param-range {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  color: var(--muted);
  font: 400 9.5px var(--font-mono);
}
.torno-param-track {
  position: relative;
  min-width: 0;
}
/* In ink: its track is a thin line, which the accent never is. */
.torno-param-slider {
  display: block;
  width: 100%;
  margin: 0;
  accent-color: var(--ink);
}
/* The file's value, where it stands between the two ends of the thumb's 16 px travel. */
.torno-param-was {
  position: absolute;
  top: -3px;
  bottom: -3px;
  left: calc(8px + (100% - 16px) * var(--torno-at));
  width: 2px;
  background: var(--muted);
  transform: translateX(-50%);
  pointer-events: none;
}
.torno-param-kept {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--ink-2);
  font-size: 12px;
}
.torno-param-kept > span {
  flex: 1 1 8em;
}

/* Finding: each comment shows under its line, whole, in the width of the panel. An open row says it below already. */
.torno-params .torno-params-rows[data-finding] .torno-param-doc {
  display: block;
  grid-column: 1 / -1;
  grid-row: 2;
  padding-bottom: 4px;
  overflow: visible;
  color: var(--muted);
  font-size: 11.5px;
  line-height: 1.35;
  white-space: normal;
  overflow-wrap: anywhere;
}
.torno-params .torno-params-rows[data-finding] .torno-param-doc:empty,
.torno-params .torno-params-rows[data-finding] .torno-param[data-open] .torno-param-doc {
  display: none;
}
@container (min-width: 360px) {
  .torno-params .torno-params-rows[data-finding] .torno-param-line {
    grid-template-columns: minmax(0, 1fr) 50px 66px;
  }
}

/* What a row says besides. */
.torno-param-note {
  padding-bottom: 4px;
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.torno-params .torno-params-warn {
  color: var(--warn);
  overflow-wrap: anywhere;
}
`
