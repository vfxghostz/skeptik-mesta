const form = document.querySelector('#observation');
const result = document.querySelector('#count-result');
const kind = document.querySelector('#count-kind');
const minutes = document.querySelector('#count-minutes');
const total = document.querySelector('#count-total');
const format = new Intl.NumberFormat('ru-KZ', { maximumFractionDigits: 1 });

form.addEventListener('input', () => { result.value = ''; });
form.addEventListener('submit', event => {
  event.preventDefault();
  const duration = minutes.valueAsNumber;
  const count = total.valueAsNumber;
  const rate = count * 60 / duration;
  const unit = kind.value === 'cars' ? 'машин' : 'чел.';
  result.value = format.format(count) + ' за ' + duration + ' мин · ' + format.format(rate) + ' ' + unit + '/ч в интервале замера';
});
