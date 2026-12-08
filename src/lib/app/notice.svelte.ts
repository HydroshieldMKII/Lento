export class Notice {
  text = $state('');
  #timer: ReturnType<typeof setTimeout> | undefined;

  show = (text: string, ms = 3500) => {
    this.text = text;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.text = ''), ms);
  };
}
