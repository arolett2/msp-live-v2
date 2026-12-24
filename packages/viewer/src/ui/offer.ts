// The pop-up that says why there is nothing to show, with buttons for what can be shown instead.
import type { Offer, OfferId } from '../camera/arrival.ts'
import type { Store } from '../state/store.ts'
import { byId, make } from './elements.ts'

export function showOffers(store: Pick<Store, 'setUi'>, message: string, offers: readonly Offer[], take: (id: OfferId) => void): void {
  byId('blk-offer').replaceChildren(make('p', 'offer-msg', message), ...offers.map(({ id, label, note }) => {
    const button = make('button', '', label)
    button.type = 'button'
    button.dataset['offer'] = id
    button.append(make('small', '', note))
    button.onclick = () => {
      store.setUi({ popover: undefined })
      take(id)
    }
    return button
  }))
  store.setUi({ popover: 'offer' })
}
