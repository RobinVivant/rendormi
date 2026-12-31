import type { ComponentChildren } from 'preact'

const Icon = ({ children }: { children: ComponentChildren }) => <svg class="ic" viewBox="0 0 24 24" aria-hidden="true">{children}</svg>

export const Moon = () => <Icon><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" /></Icon>
export const Sun = () => <Icon><circle cx="12" cy="12" r="4.2" /><path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M5.5 18.5l1.4-1.4M17.1 6.9l1.4-1.4" /></Icon>
export const Eye = () => <Icon><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.8" /></Icon>
export const Bottle = () => <Icon><path d="M9.5 6.5h5M10.5 6.5V4.2a1.5 1.5 0 0 1 3 0v2.3M9 6.5v2L7.8 10.700A3 3 0 0 0 7.5 12v6.500A2.5 2.5 0 0 0 10 21h4a2.5 2.5 0 0 0 2.5-2.500V12a3 3 0 0 0-.3-1.300L15 8.500v-2M7.5 14h4" /></Icon>
export const Bowl = () => <Icon><path d="M3.5 11.500h17a8.5 8.5 0 0 1-5 7.700V20.500h-7v-1.300a8.5 8.5 0 0 1-5-7.700ZM9 8c0-1.5 1.5-1.5 1.5-3M13.5 8c0-1.5 1.5-1.5 1.5-3" /></Icon>
export const Pen = () => <Icon><path d="m4 20 1-4L16.5 4.500a2.1 2.1 0 0 1 3 3L8 19l-4 1ZM14.5 6.500l3 3" /></Icon>
export const House = () => <Icon><path d="M4 11 12 4l8 7M6 9.500V20h12V9.500M10 20v-5.500h4V20" /></Icon>
export const Gear = () => <Icon><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2.2" /><circle cx="9" cy="17" r="2.2" /></Icon>
export const Expand = () => <Icon><path d="M14 4.500h5.500V10M19.5 4.5 13 11M10 19.500H4.500V14M4.5 19.5 11 13" /></Icon>
export const Close = () => <Icon><path d="M6 6l12 12M18 6 6 18" /></Icon>
export const Check = () => <Icon><path d="m5 12.500 4.500 4.500L19 7.500" /></Icon>
export const Left = () => <Icon><path d="m14.5 5-7 7 7 7" /></Icon>
export const Right = () => <Icon><path d="m9.5 5 7 7-7 7" /></Icon>
export const Arrow = () => <Icon><path d="M4 12h15.5M13.500 6l6 6-6 6" /></Icon>
export const Up = () => <Icon><path d="M12 19.500V5M5.5 11.5 12 5l6.5 6.5" /></Icon>
export const Down = () => <Icon><path d="M12 4.500V19M5.5 12.500 12 19l6.5-6.500" /></Icon>
export const Turn = () => <Icon><path d="M20 12a8 8 0 1 1-2.600-5.900" /></Icon>
export const Paper = () => <Icon><path d="M6.500 3.500h7L18 8v12.500H6.500ZM13.500 3.500V8H18M9.500 12.500h5M9.500 16h5" /></Icon>
export const Picture = () => <Icon><path d="M4 5.500h16v13H4ZM4 16l4.500-4.500 3.500 3.500 3-3 5 5" /><circle cx="15.500" cy="9.300" r="1.300" /></Icon>
export const Mic = () => <Icon><path d="M12 3.500a2.700 2.700 0 0 0-2.700 2.700v5.300a2.700 2.700 0 0 0 5.400 0V6.200A2.700 2.700 0 0 0 12 3.500ZM6 11.500a6 6 0 0 0 12 0M12 17.500v3" /></Icon>
export const Play = () => <Icon><path d="M8.500 5.500v13l10-6.500Z" fill="currentColor" /></Icon>
export const Pause = () => <Icon><path d="M9 6v12M15 6v12" stroke-width="3" /></Icon>
export const Flag = () => <Icon><path d="M6 21V4.500M6 5c4-2.5 7 2.5 12 0v8.500c-5 2.5-8-2.5-12 0" /></Icon>
export const Phone = () => <Icon><path d="M8 3h8a1.500 1.500 0 0 1 1.500 1.500v15A1.500 1.500 0 0 1 16 21H8a1.500 1.500 0 0 1-1.500-1.500v-15A1.500 1.500 0 0 1 8 3ZM11 18h2" /></Icon>
export const Laptop = () => <Icon><path d="M5.500 5.500h13V16h-13ZM2.500 19h19" /></Icon>
export const Key = () => <Icon><circle cx="8" cy="15.500" r="4" /><path d="m11 12.500 8.500-8.500M16.500 7l3 3M13.500 10l2 2" /></Icon>

/** A moon and a small sun: asleep, awake. */
export const Mark = () => (
  <svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
    <path class="mark-moon" d="M27.5 19.200A12.2 12.2 0 1 1 13 4.300a10 10 0 0 0 14.5 14.900Z" />
    <circle class="mark-sun" cx="22.5" cy="8.5" r="3.6" />
  </svg>
)
