import { observable } from '../store';

export class Notice {
  text = '';
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    observable(this);
  }

  show = (text: string, ms = 3500) => {
    this.text = text;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.text = ''), ms);
  };
}
