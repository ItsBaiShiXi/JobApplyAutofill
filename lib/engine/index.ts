// 通用填表原语，和 ATS 无关。adapter 只负责找到元素，写值一律走这里。
export { setChecked } from './choice';
export { chooseAriaOption, chooseListedOption, isAriaCombobox, isSelectOnly, type AriaComboboxOptions } from './combobox';
export { mouseDown, pressKey, realClick } from './events';
export { FillError } from './fillError';
export { cleanLabel, labelFor, visibleText } from './labelFor';
export { chooseFromListbox, isListboxButton, listboxButtonValue, readListboxOptions } from './listbox';
export { normText, pickOption, pickOptionIndex, type PickMode } from './pickOption';
export {
  chooseNativeOption,
  chooseOption,
  chooseReactSelect,
  isReactSelectInput,
  isReactSelectMulti,
  nativeSelectOptions,
  reactSelectValues,
  readOptions,
  readReactSelectOptions,
  type ChooseOptions,
  type SelectLike,
} from './select';
export { setNativeValue, setText, type TextControl } from './setValue';
export { chooseSuggestion, type SuggestOptions, type Suggestions } from './suggest';
export { isPressed, pressedIndex, pressToggle } from './toggle';
export { docToFile, dropFiles, setFiles, uploadDoc } from './uploadFile';
export { sleep, waitFor, waitForSelector, type WaitOptions } from './waitFor';
