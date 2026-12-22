import icon from './ownvero-social.svg'

/** The Ownvero Social icon, exactly as supplied. Decorative unless `label` is passed. */
export function AppIcon({ size = 28, label = '' }: { size?: number; label?: string }) {
  return <img src={icon.src} width={size} height={size} alt={label} style={{ display: 'block', flex: 'none' }} />
}
