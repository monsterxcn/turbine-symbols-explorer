import { EngineeringSwap } from './EngineeringValue'
import { hardwareAddressInfo } from '../lib/hardwareAddress'
import { ParamEmpty } from './ParamEmpty'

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
  if (!info) return <ParamEmpty />
  return (
    <EngineeringSwap
      primary={info.programAddress}
      alternate={info.wiringAddress}
      className={`hardware-address ${className}`.trim()}
    />
  )
}
