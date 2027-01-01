// Cornerfold's own icons. They are drawn for this app, on the paper it is about: straight cuts, square ends and
// sharp corners, the way paper is cut and folded, and every document carries the folded top-right corner that is
// Cornerfold's mark. Each is drawn on a 24-unit grid, in a 1.75 stroke of the current text colour.
//
// The names match the icons they replaced, so a component asks for what it shows ("Lock", "Scissors").
import type { ReactNode, SVGProps } from 'react'

type Props = Omit<SVGProps<SVGSVGElement>, 'ref'> & { size?: number | string }

function icon(name: string, body: ReactNode) {
  function Icon({ size = 24, strokeWidth = 1.75, className, ...rest }: Props) {
    // Decorative unless given a name: a label makes it an image that is read out.
    const named = 'aria-label' in rest && rest['aria-label']
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="square"
        strokeLinejoin="miter"
        className={['cf-icon', className].filter(Boolean).join(' ')}
        aria-hidden={named ? undefined : 'true'}
        role={named ? 'img' : undefined}
        focusable="false"
        {...rest}
      >
        {body}
      </svg>
    )
  }
  Icon.displayName = name
  return Icon
}

/** A sheet with its top-right corner folded over: Cornerfold's mark, and the base of every document icon. */
const SHEET = <path d="M5 3h9.5L19 7.5V21H5z M14.5 3v4.5H19" />
/** The same sheet, smaller and lower left, for icons that add a mark beside it. */
const SMALL_SHEET = <path d="M3 7h8.5L15 10.5V21H3z M11.5 7v3.5H15" />
const LENS = <path d="M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M16 16l4.5 4.5" />
const BRACKETS = <path d="M3 8V3h5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5" />

// Working and closing
export const LoaderCircle = icon('LoaderCircle', <path d="M12 3a9 9 0 1 0 9 9" />)
export const X = icon('X', <path d="M6 6l12 12 M18 6 6 18" />)
export const Check = icon('Check', <path d="M4.5 12.5l5 5L19.5 7" />)
export const Plus = icon('Plus', <path d="M12 5v14 M5 12h14" />)
export const Minus = icon('Minus', <path d="M5 12h14" />)
export const ChevronLeft = icon('ChevronLeft', <path d="M15 5l-7 7 7 7" />)
export const ChevronRight = icon('ChevronRight', <path d="M9 5l7 7-7 7" />)
export const CornerDownLeft = icon('CornerDownLeft', <path d="M20 5v6a3 3 0 0 1-3 3H5 M9 10l-4 4 4 4" />)

// Documents
export const FileText = icon('FileText', <>{SHEET}<path d="M8.5 12h7 M8.5 15.5h7 M8.5 8.5h3" /></>)
export const FilePlus2 = icon('FilePlus2', <>{SHEET}<path d="M12 11v7 M8.5 14.5h7" /></>)
export const Merge = icon('Merge', <path d="M7 12h7.5l3.5 3.5V22H7z M14.5 12v3.5H18 M3 2.5l5 5 M8.5 3.5v4.5H4 M21 2.5l-5 5 M15.5 3.5v4.5H20" />)
export const Redact = icon('Redact', <>{SHEET}<path d="M8 10.5h8v3H8z" fill="currentColor" /><path d="M8.5 17h7 M8.5 7.5h3" /></>)
export const FileImage = icon('FileImage', <>{SHEET}<path d="M8 17.5l2.5-3 2 2 1.5-1.5 2 2.5 M10 10.5h.01" /></>)
export const Copy = icon('Copy', <>{SMALL_SHEET}<path d="M8 3h8.5L21 7.5V17" /></>)
export const CopyPlus = icon('CopyPlus', <>{SMALL_SHEET}<path d="M8 3h8.5L21 7.5V17 M9 12.5v5 M6.5 15h5" /></>)
export const GitCompareArrows = icon('GitCompareArrows', <path d="M2.5 5H9l2.5 2.5V19h-9z M12.5 5H19l2.5 2.5V19h-9z M9 5v2.5h2.5 M19 5v2.5h2.5" />)
export const SquareSplitHorizontal = icon('SquareSplitHorizontal', <path d="M3 3h7v18H3z M14 3h4.5L21 5.5V21h-7z M18.5 3v2.5H21" />)
export const ArrowDownUp = icon('ArrowDownUp', <path d="M7 4v15 M3.5 15.5 7 19l3.5-3.5 M17 20V5 M13.5 8.5 17 5l3.5 3.5" />)
export const FlipVertical2 = icon('FlipVertical2', <path d="M7 8.5 12 4l5 4.5z M7 15.5 12 20l5-4.5z M3 12h1.5 M8 12h2.5 M13.5 12h2.5 M19.5 12H21" />)
export const Shrink = icon('Shrink', <path d="M14 4v6h6 M10 20v-6H4 M14 10l6.5-6.5 M10 14l-6.5 6.5" />)
export const Maximize2 = icon('Maximize2', <path d="M14 4h6v6 M10 20H4v-6 M20 4l-6.5 6.5 M4 20l6.5-6.5" />)
export const Crop = icon('Crop', <path d="M6 2v16h16 M2 6h16v16" />)
export const Scissors = icon('Scissors', <path d="M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M8.5 7.5 20 18.5 M8.5 16.5 20 5.5" />)
export const RotateCw = icon('RotateCw', <path d="M20 12a8 8 0 1 1-2.4-5.7 M20 3v4.5h-4.5" />)
export const RotateCcw = icon('RotateCcw', <path d="M4 12a8 8 0 1 0 2.4-5.7 M4 3v4.5h4.5" />)
export const Undo2 = icon('Undo2', <path d="M8.5 13.5 4 9l4.5-4.5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />)
export const Redo2 = icon('Redo2', <path d="M15.5 13.5 20 9l-4.5-4.5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />)
export const Trash2 = icon('Trash2', <path d="M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7" />)
export const ArrowDownToLine = icon('ArrowDownToLine', <path d="M12 3v12 M6.5 9.5 12 15l5.5-5.5 M4 20h16" />)

// Pictures
export const Images = icon('Images', <path d="M3 7h14v14H3z M7 3h14v14 M3 18l4.5-5 4 4.5 2-2 3.5 3.5 M12.5 11h.01" />)
export const ImageDown = icon('ImageDown', <path d="M13 19H3V5h18v6 M3 16l4.5-5 4 4.5 M14.5 9h.01 M18.5 14v7 M15.5 18l3 3 3-3" />)
export const LayoutGrid = icon('LayoutGrid', <path d="M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z" />)

// Marks put on pages
export const Hash = icon('Hash', <path d="M5 9h15 M4 15h15 M10 3 8 21 M16 3l-2 18" />)
export const Type = icon('Type', <path d="M4 7V4h16v3 M12 4v16 M9 20h6" />)
export const Droplets = icon('Droplets', <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z M9 14.5a3 3 0 0 0 3 3" />)
export const Camera = icon('Camera', <path d="M3 7h4.5L9 4.5h6L16.5 7H21v12.5H3z M12 16.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5z" />)
export const CameraSwitch = icon('CameraSwitch', <path d="M4 11a8 8 0 0 1 14-4.5L20 9 M20 4v5h-5 M20 13a8 8 0 0 1-14 4.5L4 15 M4 20v-5h5" />)
export const Lamp = icon('Lamp', <path d="M13.5 2.5 5 13.5h6.5l-1 8L19 10.5h-6.5z" />)
export const Mask = icon('Mask', <><path d="M3 5h18v14H3z M6.5 9.5h4" /><path d="M6 13h7.5v2.5H6z" fill="currentColor" /><path d="M16 14.25h2" /></>)
export const Signature = icon('Signature', <path d="M3 16.5c2.5-5 4.5-8 6-8.5s.5 7.5-1 8.5 2.5-4 4-4 .5 3.5 2 3.5 2.5-2 4-2 M3 20.5h18" />)
export const Highlighter = icon('Highlighter', <path d="M8.5 12.5 16.5 4l4 4-8.5 8.5z M8.5 12.5 6.5 17.5l1 1 4.5-2 M3 21h18" />)
export const Square = icon('Square', <path d="M4 5h16v14H4z" />)
export const CircleShape = icon('CircleShape', <ellipse cx="12" cy="12" rx="8.5" ry="7" />)
export const LineShape = icon('LineShape', <path d="M4.5 19.5l15-15" />)
export const ArrowShape = icon('ArrowShape', <path d="M4.5 19.5l14-14 M9.5 5h9.5v9.5" />)
export const Note = icon('Note', <path d="M3.5 4h17v12.5H11l-4.5 4v-4h-3z M7.5 8.5h9 M7.5 12h6" />)
export const Underline = icon('Underline', <path d="M7 4v7a5 5 0 0 0 10 0V4 M5 20.5h14" />)
export const AlignLeft = icon('AlignLeft', <path d="M4 5.5h16 M4 10h9 M4 14.5h16 M4 19h9" />)
export const AlignCenter = icon('AlignCenter', <path d="M4 5.5h16 M7.5 10h9 M4 14.5h16 M7.5 19h9" />)
export const AlignRight = icon('AlignRight', <path d="M4 5.5h16 M11 10h9 M4 14.5h16 M11 19h9" />)
export const BringForward = icon('BringForward', <><path d="M3.5 3.5h11v11h-11z" fill="currentColor" fillOpacity="0.35" /><path d="M17.5 9.5h3v11h-11v-3" /></>)
export const SendBack = icon('SendBack', <><path d="M14.5 6.5v-3h-11v11h3" /><path d="M9.5 9.5h11v11h-11z" fill="currentColor" fillOpacity="0.12" /><path d="M12.5 17l5-4.5" /></>)
export const PanelTop = icon('PanelTop', <>{SHEET}<path d="M8 9.5h5 M8 18h8" /></>)
export const PenLine = icon('PenLine', <path d="M15 4l5 5L9 20H4v-5z M12 7l5 5 M13 21h8" />)
export const Tag = icon('Tag', <path d="M3 3h8.5l9.5 9.5-8.5 8.5L3 11.5z M7.5 7.5h.01" />)
export const Ruler = icon('Ruler', <path d="M3 16.5 16.5 3 21 7.5 7.5 21z M7 12.5l2 2 M10 9.5l2 2 M13 6.5l2 2" />)
export const CalendarDays = icon('CalendarDays', <path d="M3 5h18v16H3z M3 10h18 M8 2.5v5 M16 2.5v5 M7.5 14h.01 M12 14h.01 M16.5 14h.01 M7.5 17.5h.01 M12 17.5h.01" />)
export const FormFields = icon('FormFields', <path d="M3 4h18v6H3z M6.5 7h4 M3 14.5h5v5H3z M4.3 17l1.2 1.2 1.7-2 M12 17h9" />)
export const RadioDot = icon('RadioDot', <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" /></>)
export const DropList = icon('DropList', <path d="M3 6h18v7H3z M15 8.5l2 2 2-2 M6 9.5h5 M5 17h14 M5 20.5h14" />)
export const TickBox = icon('TickBox', <path d="M4 4h16v16H4z M8 12l3 3 5.5-6" />)
export const EditText = icon('EditText', <path d="M4 6V4h11v2 M9.5 4v14 M7 18h5 M14.5 19.5l.6-2.6 5-5 2 2-5 5z" />)
export const Initials = icon('Initials', <path d="M3 17l3.6-9.500 3.600 9.500 M4.300 13.800h4.700 M13.500 7.500v9.500h3.200a2.600 2.600 0 0 0 0-5.200h-3.200h2.700a2.150 2.150 0 0 0 0-4.300z M3 20.500h18" />)
export const AskSign = icon('AskSign', <path d="M3.500 4h12v7 M3.500 4v16h7.500 M6.500 8h6 M6.500 11.500h4 M21 12.500l-8 3.200 3.200 1.400 1.400 3.400z" />)
export const Send = icon('Send', <path d="M20.500 3.500L3.500 10.200l6.800 3 3 6.800z M20.500 3.500l-10.200 9.700" />)
export const Share = icon('Share', <path d="M12 15V3.500 M7.500 8L12 3.500 16.500 8 M7 11.500H4.500V20.500h15v-9H17" />)
export const User = icon('User', <path d="M12 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.500 21c0-4 3.200-6.500 7.500-6.500s7.500 2.500 7.500 6.500" />)
export const Seal = icon('Seal', <path d="M12 3a6 6 0 1 0 0 12a6 6 0 0 0 0-12z M8.5 14.2L7 21l5-2.6L17 21l-1.5-6.8" />)
export const SealCheck = icon('SealCheck', <path d="M12 3a6 6 0 1 0 0 12a6 6 0 0 0 0-12z M8.5 14.2L7 21l5-2.6L17 21l-1.5-6.8 M9.6 9l1.8 1.8 3.2-3.4" />)
export const TextShapes = icon('TextShapes', <><path d="M3 7V4h11v3 M8.5 4v11 M6.5 15h4 M14 12.5h7v7h-7z" /></>)
export const TextLines = icon('TextLines', <path d="M3 4h18v16H3z M6.5 8.5h11 M6.5 12h11 M6.5 15.5h6" />)
export const ListChecks = icon('ListChecks', <path d="M11 6h10 M11 12h10 M11 18h10 M3 6l1.5 1.5L7.5 4.5 M3 12l1.5 1.5 3-3 M3 18l1.5 1.5 3-3" />)

// Looking and finding
export const Search = icon('Search', LENS)
export const ZoomIn = icon('ZoomIn', <>{LENS}<path d="M10.5 8v5 M8 10.5h5" /></>)
export const ZoomOut = icon('ZoomOut', <>{LENS}<path d="M8 10.5h5" /></>)
export const ScanText = icon('ScanText', <>{BRACKETS}<path d="M7.5 9h9 M7.5 12h9 M7.5 15h5.5" /></>)
export const ScanClean = icon('ScanClean', <>{BRACKETS}<path d="M7.5 10.5l9-3 M7.5 13h9 M7.5 16.5h9" /></>)
export const Flatten = icon('Flatten', <path d="M7 4l11 2.5 2 14L4 17z M7 4h-3 M20 20.5v-3.5" />)
export const Sheets = icon('Sheets', <path d="M3 5h18v14H3z M12 5v14 M6 9h3 M6 12h3 M15 9h3 M15 12h3" />)
export const Mend = icon('Mend', <>{SHEET}<path d="M12 10v7 M8.5 13.5h7" /></>)
export const FileWord = icon('FileWord', <>{SHEET}<path d="M8 12.5l1.3 5 2.2-4 2.2 4 1.3-5" /></>)
export const ArchiveBox = icon('ArchiveBox', <path d="M3 4h18v5H3z M5 9v11h14V9 M9.5 13h5" />)
export const Globe = icon('Globe', <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.500 5.600 12 3z" />)
export const FileSlides = icon('FileSlides', <>{SHEET}<path d="M7.5 11.5h9v5.5h-9z M12 17v2.5 M10 19.5h4" /></>)
export const FileTable = icon('FileTable', <>{SHEET}<path d="M8 11.5h8v6.5H8z M8 14.7h8 M12 11.5v6.5" /></>)
export const Grid = icon('Grid', <><path d="M3 4h14l4 4v12H3z M17 4v4h4 M3 12h18 M3 16h18 M9 8v12" /><path d="M3 4h6v4H3z" fill="currentColor" /></>)
export const Slides = icon('Slides', <path d="M3 4h14l4 4v9H3z M17 4v4h4 M7.5 13.5v-2 M11 13.5v-4 M14.5 13.5v-1 M12 17v4 M8 21h8" />)
export const Phone = icon('Phone', <path d="M6 2.5h12v19H6z M6 17.5h12 M8.5 14.5l2.5-3 2 2 1.2-1.2 1.8 2.2 M10 8h.01" />)
export const Markdown = icon('Markdown', <>{SHEET}<path d="M8 17v-5l2 2.5 2-2.5v5 M15.5 12v5 M14 15.5l1.5 1.5 1.5-1.5" /></>)
export const ScanSearch = icon('ScanSearch', <>{BRACKETS}<path d="M11 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M13.5 13.5l3 3" /></>)
export const Eye = icon('Eye', <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z M12 9.5l2.5 2.5-2.5 2.5L9.5 12z" />)
export const EyeOff = icon('EyeOff', <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z M4 4l16 16" />)

// Safety, settings and state
export const Lock = icon('Lock', <path d="M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4 M12 15v2" />)
export const LockOpen = icon('LockOpen', <path d="M5 11h14v10H5z M8 11V7a4 4 0 0 1 7.6-1.7 M12 15v2" />)
export const ShieldCheck = icon('ShieldCheck', <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M8.5 12l2.5 2.5 4.5-4.5" />)
export const UserX = icon('UserX', <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5 M17 8l4.5 4.5 M21.5 8 17 12.5" />)
export const SlidersHorizontal = icon('SlidersHorizontal', <path d="M3 6h18 M3 12h18 M3 18h18 M7 4h2v4H7z M14 10h2v4h-2z M9 16h2v4H9z" />)
export const Palette = icon('Palette', <><path d="M12 21a9 9 0 1 1 0-18z" fill="currentColor" stroke="none" /><path d="M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18z" /></>)
export const Wrench = icon('Wrench', <path d="M3.5 20.5l7.5-7.5 M14.5 3.5a5 5 0 0 0-4 7l2.5 2.5a5 5 0 0 0 7-4l-3 3-3.5-3.5 3-3z" />)
export const WifiOff = icon('WifiOff', <path d="M2 8.5a15 15 0 0 1 20 0 M5.5 12a10 10 0 0 1 13 0 M9 15.5a5 5 0 0 1 6 0 M12 19.5h.01 M3 3l18 18" />)
export const CloudOff = icon('CloudOff', <path d="M7 19a4.5 4.5 0 0 1-.5-9 6 6 0 0 1 11.5 1.5A3.75 3.75 0 0 1 17.5 19z M3 3l18 18" />)

/** For components that take an icon as a value. */
export type IconComponent = typeof Check
