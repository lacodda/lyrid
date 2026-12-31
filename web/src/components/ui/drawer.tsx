import { createContext, useContext, useRef, type ComponentProps } from 'react'
import { Drawer as Base } from '@base-ui/react/drawer'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'dowel-ui'
import { DialogActions, DialogBody, DialogHeader, openingFocus } from './dialog'
import { LayerProvider } from './layer'

/*
 * Drawer.
 *
 * A panel that slides in from an edge and holds the screen while it is there -
 * a filter sheet, a detail pane, a form too long to centre. Modal like Dialog,
 * placed like nothing else.
 *
 * Base UI positions none of it. Unlike Popover there is no Positioner and no
 * anchor to measure against; the edge it comes from is entirely CSS, which is
 * what the `side` variant is. It drives three things at once and they have to
 * agree: where the Viewport pushes the panel, which border it grows against,
 * and which way it is translated while opening and closing.
 *
 * `swipeDirection` is the other half and cannot be inferred here: it lives on
 * the root, while `side` lives on the popup, so the two are set together by
 * hand - `side="right"` with `swipeDirection="right"`, `side="bottom"` with
 * `down`, which is Base UI's default. Left unmatched, the drawer slides in
 * from one edge and is flicked away towards another.
 *
 * The transitions key off `data-starting-style` and `data-ending-style` rather
 * than `data-closed`. That is Base UI's own convention for the drawer, and the
 * reason is that a drawer is dragged as well as animated: the popup carries a
 * live `--drawer-swipe-movement-*` while a finger is on it, and the transform
 * has to compose with that rather than replace it.
 *
 * The anatomy is the dialog's, taken from it rather than copied: a header that
 * stays, a body that scrolls, and the actions pinned to the bottom edge. The
 * panel used to scroll as a whole, which on a tall form took the buttons down
 * with it. A popup opened inside - the menu on a row of the assistant's chat
 * in kilna, which opened underneath the drawer - rides a layer above it.
 *
 * **`modal={false}` is a sheet over a page that goes on.** A card over a map:
 * the map beside it is where the next thing is picked. lyrid had to build that
 * one by hand, because everything that makes this drawer modal - the scrim, a
 * frame the size of the window that takes every press, the layer above every
 * other - was drawn whatever the root was told. Said on the root it now reaches
 * the popup: no scrim, a frame that lets presses through everywhere but the
 * panel, the floating layer, and the focus on the panel itself, since a card
 * that opened by a press on a star should not answer with a ring round its
 * close button. A press on the page is then the page's, and closes nothing.
 */

/** The Viewport: the whole window, pushing the popup to one edge.
 *
 * It is separate from the popup because a drawer that is its own positioner
 * cannot be scrolled independently of where it sits - and the panel needs to
 * scroll while the edge it is pinned to does not move.
 *
 * The edge is chosen on Base UI's Viewport itself, the popup's own parent.
 * It used to be chosen on a frame around it, while the Viewport filled the
 * frame's width and laid the popup out from its start - so a drawer asked for
 * from the right opened on the left, and nothing but a reader's eye (and
 * austeris's) noticed: the stand photographs its overlays closed. */
const drawerViewportVariants = cva('flex w-full', {
  variants: {
    side: {
      right: 'justify-end',
      left: 'justify-start',
      bottom: 'items-end',
    },
  },
  defaultVariants: { side: 'right' },
})

export const drawerPopupVariants = cva(
  [
    // The presses on it are its own whatever frame it stands in: over a page
    // that goes on, the frame lets them through.
    'pointer-events-auto flex flex-col overflow-hidden',
    'border-line bg-raise text-text shadow-float',
    'focus-visible:outline-none',
    // Composed with the live swipe offset rather than replacing it, so a
    // half-dragged drawer animates from where the finger left it.
    '[transition:transform_var(--duration-base)_var(--ease-out)]',
    'will-change-transform',
  ],
  {
    variants: {
      /* Where it comes from. The three the products of the line reach for:
       * a right-hand pane, its mirror, and a bottom sheet. */
      side: {
        right: [
          'h-full border-l',
          '[transform:translateX(var(--drawer-swipe-movement-x))]',
          'data-[starting-style]:[transform:translateX(100%)]',
          'data-[ending-style]:[transform:translateX(100%)]',
        ],
        left: [
          'h-full border-r',
          '[transform:translateX(var(--drawer-swipe-movement-x))]',
          'data-[starting-style]:[transform:translateX(-100%)]',
          'data-[ending-style]:[transform:translateX(-100%)]',
        ],
        bottom: [
          'w-full rounded-t-xl border-t',
          '[transform:translateY(var(--drawer-swipe-movement-y))]',
          'data-[starting-style]:[transform:translateY(100%)]',
          'data-[ending-style]:[transform:translateY(100%)]',
        ],
      },
      /* How much of the window it takes, across the edge it comes from: the
       * width of a side panel, the height of a bottom sheet. A filter sheet
       * and a detail pane are different sizes of the same thing. */
      size: {
        sm: '',
        md: '',
        lg: '',
        xl: '',
        full: '',
      },
    },
    compoundVariants: [
      { side: ['right', 'left'], size: 'sm', className: 'w-[min(20rem,calc(100vw-3rem))]' },
      { side: ['right', 'left'], size: 'md', className: 'w-[min(24rem,calc(100vw-3rem))]' },
      { side: ['right', 'left'], size: 'lg', className: 'w-[min(32rem,calc(100vw-3rem))]' },
      { side: ['right', 'left'], size: 'xl', className: 'w-[min(48rem,calc(100vw-3rem))]' },
      { side: ['right', 'left'], size: 'full', className: 'w-[calc(100vw-3rem)]' },
      // A sheet is capped rather than sized, so a short one stays short - up
      // to `full`, which is set, so the body fills it while content loads.
      { side: 'bottom', size: 'sm', className: 'max-h-[40vh]' },
      { side: 'bottom', size: 'md', className: 'max-h-[80vh]' },
      { side: 'bottom', size: 'lg', className: 'max-h-[90vh]' },
      { side: 'bottom', size: 'xl', className: 'max-h-[calc(100dvh-3rem)]' },
      { side: 'bottom', size: 'full', className: 'h-[calc(100dvh-3rem)]' },
    ],
    defaultVariants: { side: 'right', size: 'md' },
  },
)

/** The frame the viewport stands in: over a page that holds still, or over one
 * that goes on and is given every press the panel does not take. */
const drawerFrameVariants = cva('fixed inset-0 flex', {
  variants: {
    live: {
      false: '[z-index:var(--z-modal)]',
      true: 'pointer-events-none [z-index:var(--z-floating)]',
    },
  },
  defaultVariants: { live: false },
})

/** With the top of the window left alone, a side panel no longer runs from edge
 * to edge: it has a top edge and a corner, where a sheet has a ceiling. */
const drawerTopVariants = cva('', {
  variants: { side: { right: '', left: '', bottom: '' }, below: { true: '' } },
  compoundVariants: [
    { side: 'right', below: true, className: 'rounded-tl-xl border-t' },
    { side: 'left', below: true, className: 'rounded-tr-xl border-t' },
    { side: 'bottom', below: true, className: 'max-h-full' },
  ],
  defaultVariants: { side: 'right' },
})

/** What the root was told of the page behind, for the popup that draws it. */
const LivePage = createContext(false)

/** The root. Controlled with `open` and `onOpenChange`, or left to manage
 * itself around a `DrawerTrigger`. `modal={false}` leaves the page in reach:
 * the panel closes by its own button, by Escape and by a swipe, and a press
 * beside it is the page's - unless `disablePointerDismissal` says otherwise. */
export function Drawer<Payload = unknown>({
  modal = true,
  disablePointerDismissal = modal === false,
  ...props
}: Base.Root.Props<Payload>) {
  return (
    <LivePage value={modal === false}>
      <Base.Root modal={modal} disablePointerDismissal={disablePointerDismissal} {...props} />
    </LivePage>
  )
}

/** What opens it. Give it `render` to use your own button. */
export const DrawerTrigger = Base.Trigger

/** What closes it - the same, for a cancel button or an X. */
export const DrawerClose = Base.Close

/** The scrim. Dark because a drawer is modal: what is behind it is out of
 * reach, and saying so with contrast is the only thing that reads at a
 * glance. */
export function DrawerBackdrop({ className, ...props }: Base.Backdrop.Props) {
  return (
    <Base.Backdrop
      className={cn(
        'fixed inset-0 bg-black/50 backdrop-blur-[2px]',
        '[z-index:var(--z-overlay)]',
        '[transition:opacity_var(--duration-base)_var(--ease-out)]',
        'data-[closed]:opacity-0 data-[starting-style]:opacity-0',
        className,
      )}
      {...props}
    />
  )
}

export interface DrawerPopupProps
  extends Base.Popup.Props,
    VariantProps<typeof drawerPopupVariants> {
  /** Where to portal to. Defaults to the document body, which is what keeps
   * the popup from being clipped by an ancestor. Pass an element to put it
   * somewhere else - inside an overlay that is already open, or into a
   * container being screenshotted. */
  container?: Base.Portal.Props['container']
  /** Whether to draw the scrim. On by default, and it should stay on for
   * anything a person actually uses: the dim is what says the page behind is
   * out of reach. Turn it off where the popup is shown alongside other things
   * on purpose - a component gallery, a screenshot - because a scrim is
   * `position: fixed` and covers everything, not only its own container.
   *
   * There is none under a drawer with `modal={false}`, where the page is not
   * out of reach. */
  backdrop?: boolean
  /** How much of the top of the window the panel leaves alone, in pixels or as
   * a CSS length: the search box or the player a person still needs. A sheet
   * may then grow up to it, in place of the ceiling its `size` gives. */
  headroom?: number | string
}

/** The panel. Portalled, and wrapped in its own viewport so the edge it is
 * pinned to holds still while the body scrolls. Put a `DrawerHeader`, a
 * `DrawerBody` and `DrawerActions` inside it. */
export function DrawerPopup({
  container,
  backdrop,
  headroom,
  side,
  size,
  className,
  children,
  ...props
}: DrawerPopupProps) {
  const portal = useRef<HTMLDivElement>(null)
  const live = useContext(LivePage)
  const below = headroom !== undefined

  return (
    <Base.Portal ref={portal} container={container}>
      {(backdrop ?? !live) && <DrawerBackdrop />}
      <div className={drawerFrameVariants({ live })} style={{ top: headroom }}>
        <Base.Viewport className={drawerViewportVariants({ side })}>
          <Base.Popup
            className={cn(drawerPopupVariants({ side, size }), drawerTopVariants({ side, below }), className)}
            // The dialog's rule: the body's first control, or the panel. Over
            // a page that goes on, the panel.
            initialFocus={() => (live ? portal.current!.querySelector<HTMLElement>('[role="dialog"]') : openingFocus(portal.current))}
            {...props}
          >
            {/* The content, by Base UI's name for it: a press that starts on it
              * with a mouse belongs to the words and the controls, not to a
              * swipe, so selecting a line of text no longer drags the drawer
              * shut. A finger still swipes it. `contents`, so the panel lays the
              * header, the body and the actions out itself, as before. */}
            <Base.Content className="contents">
              <LayerProvider above={live ? 'floating' : 'modal'} mount={portal}>
                {children}
              </LayerProvider>
            </Base.Content>
          </Base.Popup>
        </Base.Viewport>
      </div>
    </Base.Portal>
  )
}

/** The grip a bottom sheet is known by, first in its panel. It is a sign and
 * not a control: a swipe starts anywhere on the panel, and what closes it for
 * a reader is a button with a name. A side panel has none. */
export function DrawerGrip({ className, ...props }: ComponentProps<'span'>) {
  return <span aria-hidden className={cn('mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-edge forced-fill', className)} {...props} />
}

/** The heading. Base UI points the popup's `aria-labelledby` at it, so a
 * drawer with one is named for a screen reader without anyone arranging it. */
export function DrawerTitle({ className, ...props }: Base.Title.Props) {
  return <Base.Title className={cn('text-base font-semibold', className)} {...props} />
}

/** The line under the heading, and the popup's `aria-describedby`. */
export function DrawerDescription({ className, ...props }: Base.Description.Props) {
  return <Base.Description className={cn('mt-1 text-sm text-dim', className)} {...props} />
}

/** The top of the panel: the title, the line under it, and an action beside
 * them. The dialog's part, under the drawer's name. */
export const DrawerHeader = DialogHeader

/** The part that scrolls. The dialog's part, under the drawer's name. */
export const DrawerBody = DialogBody

/** Where the actions go, pinned to the bottom edge of the panel however
 * little is in it - a drawer is tall, and its buttons should not wander up
 * the page. The dialog's part, under the drawer's name. */
export const DrawerActions = DialogActions
