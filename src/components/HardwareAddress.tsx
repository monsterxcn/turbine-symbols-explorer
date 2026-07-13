import { EngineeringSwap } from './EngineeringValue'
import { hardwareAddressInfo } from '../lib/hardwareAddress'

export function HardwareAddressSwap({
  address,
  version,
  className = '',
}: {
  address?: string
  version: string
  className?: string
}) {
  const info = hardwareAddressInfo(address, version)
  if (!info) return <span className="param-empty">-</span>
  return (
    <EngineeringSwap
      primary={info.programAddress}
      alternate={info.wiringAddress}
      className={`hardware-address ${className}`.trim()}
    />
  )
}
