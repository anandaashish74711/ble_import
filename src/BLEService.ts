// BLEService.ts
import { Buffer } from 'buffer'
import {
  BleError,
  BleErrorCode,
  BleManager,
  Device,
  State as BluetoothState,
  LogLevel,
  type DeviceId,
  type TransactionId,
  type UUID,
  type Characteristic,
  type Base64,
  type Subscription
} from 'react-native-ble-plx'
import { PermissionsAndroid, Platform } from 'react-native'
import Toast from 'react-native-toast-message'

/**
 * BLEService
 *
 * - Adds JSON->binary encoder and binary->JSON decoder (simple TLV-like layout).
 * - Handles fragmentation (write chunking) according to requested MTU.
 * - Reassembles incoming fragmented packets into full messages.
 *
 * NOTE: If you have a specific JSON schema, replace encodeJsonToBinary / decodeBinaryToJson
 * with your exact mapping.
 */

const deviceNotConnectedErrorText = 'Device is not connected'

// Helper types
type JsonPayload = {
  version?: number
  cmd: string
  timestamp?: number
  values?: number[] // array of floats
}

type MessageCallback = (msg: JsonPayload) => void

class BLEServiceInstance {
  manager: BleManager
  device: Device | null
  characteristicMonitor: Subscription | null
  isCharacteristicMonitorDisconnectExpected = false

  // For incoming fragmentation/reassembly
  private incomingBuffer: Uint8Array | null = null
  private expectedLength: number | null = null

  // listeners for decoded messages
  private messageListeners: Set<MessageCallback> = new Set()

  constructor() {
    this.device = null
    this.characteristicMonitor = null
    this.manager = new BleManager()
    this.manager.setLogLevel(LogLevel.Verbose)
  }

  createNewManager = () => {
    this.manager = new BleManager()
    this.manager.setLogLevel(LogLevel.Verbose)
  }

  getDevice = () => this.device

  initializeBLE = () =>
    new Promise<void>(resolve => {
      const subscription = this.manager.onStateChange(state => {
        switch (state) {
          case BluetoothState.Unsupported:
            this.showErrorToast('')
            break
          case BluetoothState.PoweredOff:
            this.onBluetoothPowerOff()
            this.manager.enable().catch((error: BleError) => {
              if (error.errorCode === BleErrorCode.BluetoothUnauthorized) {
                this.requestBluetoothPermission()
              }
            })
            break
          case BluetoothState.Unauthorized:
            this.requestBluetoothPermission()
            break
          case BluetoothState.PoweredOn:
            resolve()
            subscription.remove()
            break
          default:
            console.error('Unsupported state: ', state)
        }
      }, true)
    })

  disconnectDevice = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager
      .cancelDeviceConnection(this.device.id)
      .then(() => this.showSuccessToast('Device disconnected'))
      .catch(error => {
        if (error?.code !== BleErrorCode.DeviceDisconnected) {
          this.onError(error)
        }
      })
  }

  disconnectDeviceById = (id: DeviceId) =>
    this.manager
      .cancelDeviceConnection(id)
      .then(() => this.showSuccessToast('Device disconnected'))
      .catch(error => {
        if (error?.code !== BleErrorCode.DeviceDisconnected) {
          this.onError(error)
        }
      })

  onBluetoothPowerOff = () => {
    this.showErrorToast('Bluetooth is turned off')
  }

  scanDevices = async (onDeviceFound: (device: Device) => void, UUIDs: UUID[] | null = null, legacyScan?: boolean) => {
    this.manager
      .startDeviceScan(UUIDs, { legacyScan }, (error, device) => {
        if (error) {
          this.onError(error)
          console.error(error.message)
          this.manager.stopDeviceScan()
          return
        }
        if (device) {
          onDeviceFound(device)
        }
      })
      .then(() => {})
      .catch(console.error)
  }

  connectToDevice = (deviceId: DeviceId) =>
    new Promise<Device>((resolve, reject) => {
      this.manager.stopDeviceScan()
      this.manager
        .connectToDevice(deviceId)
        .then(device => {
          // request a large MTU if possible — device.requestMTU is a shortcut (works on many phones)
          try {
            // request high MTU (251 typical max for BLE 4.2+)
            // note: this is optional and may be ignored by device
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore
            device.requestMTU && device.requestMTU(247)
          } catch (e) {
            // ignore
          }
          this.device = device
          resolve(device)
        })
        .catch(error => {
          if (error.errorCode === BleErrorCode.DeviceAlreadyConnected && this.device) {
            resolve(this.device)
          } else {
            this.onError(error)
            reject(error)
          }
        })
    })

  discoverAllServicesAndCharacteristicsForDevice = async () =>
    new Promise<Device>((resolve, reject) => {
      if (!this.device) {
        this.showErrorToast(deviceNotConnectedErrorText)
        reject(new Error(deviceNotConnectedErrorText))
        return
      }
      this.manager
        .discoverAllServicesAndCharacteristicsForDevice(this.device.id)
        .then(device => {
          resolve(device)
          this.device = device
        })
        .catch(error => {
          this.onError(error)
          reject(error)
        })
    })

  readCharacteristicForDevice = async (serviceUUID: UUID, characteristicUUID: UUID) =>
    new Promise<Characteristic>((resolve, reject) => {
      if (!this.device) {
        this.showErrorToast(deviceNotConnectedErrorText)
        reject(new Error(deviceNotConnectedErrorText))
        return
      }
      this.manager
        .readCharacteristicForDevice(this.device.id, serviceUUID, characteristicUUID)
        .then(characteristic => {
          resolve(characteristic)
        })
        .catch(error => {
          this.onError(error)
        })
    })

  writeCharacteristicWithResponseForDevice = async (serviceUUID: UUID, characteristicUUID: UUID, dataBase64: Base64) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager
      .writeCharacteristicWithResponseForDevice(this.device.id, serviceUUID, characteristicUUID, dataBase64)
      .catch(error => {
        this.onError(error)
      })
  }

  writeCharacteristicWithoutResponseForDevice = async (serviceUUID: UUID, characteristicUUID: UUID, dataBase64: Base64) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager
      .writeCharacteristicWithoutResponseForDevice(this.device.id, serviceUUID, characteristicUUID, dataBase64)
      .catch(error => {
        this.onError(error)
      })
  }

  /**
   * Public: write a JSON object. This will:
   *  - encode JSON -> binary
   *  - chunk according to MTU
   *  - write chunks sequentially (without response by default for speed)
   *
   * serviceUUID / characteristicUUID: target characteristic on Arduino device
   */
  writeJsonObject = async (serviceUUID: UUID, characteristicUUID: UUID, obj: JsonPayload, withResponse = false) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }

    const binary = this.encodeJsonToBinary(obj)
    // get MTU
    let mtu = 23 // default ATT MTU (20 payload)
    try {
      const resp = await this.manager.requestMTUForDevice(this.device.id, 247).catch(() => null)
      // Note: requestMTUForDevice returns something implementation-specific; we fallback to reading
      // device.mtu if present (some RN-ble-plx versions attach MTU to device)
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      if (this.device && (this.device.mtu || resp?.mtu)) {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        mtu = this.device.mtu || resp?.mtu || mtu
      }
    } catch (e) {
      // ignore — use default mtu = 23
    }

    // effective payload per packet is mtu - 3 (ATT header)
    const chunkSize = Math.max(1, mtu - 3)
    const chunks = this.chunkUint8Array(binary, chunkSize)

    // We'll prefix the full message with a 4-byte length header (uint32, big-endian)
    // so receiver knows when full message received.
    // Send the first chunk with length header embedded; other chunks are raw continuation bytes.

    // Create a message with length header + payload, then chunk that combined message.
    const fullWithHeader = new Uint8Array(4 + binary.length)
    const view = new DataView(fullWithHeader.buffer)
    view.setUint32(0, binary.length, false) // big-endian
    fullWithHeader.set(binary, 4)

    const fullChunks = this.chunkUint8Array(fullWithHeader, chunkSize)

    // sequential write (await each)
    for (let i = 0; i < fullChunks.length; i++) {
      const b = fullChunks[i]
      const base64 = Buffer.from(b).toString('base64')
      if (withResponse) {
        // withResponse is slower but more reliable
        // eslint-disable-next-line no-await-in-loop
        await this.writeCharacteristicWithResponseForDevice(serviceUUID, characteristicUUID, base64)
      } else {
        // eslint-disable-next-line no-await-in-loop
        await this.writeCharacteristicWithoutResponseForDevice(serviceUUID, characteristicUUID, base64)
      }
    }
  }

  /**
   * Set up monitor and reassemble incoming message fragments.
   * When a full message is reassembled and decoded to JSON, message listeners are called.
   */
  setupMonitor = (
    serviceUUID: UUID,
    characteristicUUID: UUID,
    onErrorCallback: (error: Error) => void,
    transactionId?: TransactionId,
    hideErrorDisplay?: boolean
  ) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    this.characteristicMonitor = this.manager.monitorCharacteristicForDevice(
      this.device?.id,
      serviceUUID,
      characteristicUUID,
      (error, characteristic) => {
        if (error) {
          if (error.errorCode === 2 && this.isCharacteristicMonitorDisconnectExpected) {
            this.isCharacteristicMonitorDisconnectExpected = false
            return
          }
          onErrorCallback(error)
          if (!hideErrorDisplay) {
            this.onError(error)
            this.characteristicMonitor?.remove()
          }
          return
        }
        if (characteristic?.value) {
          try {
            const incoming = Buffer.from(characteristic.value, 'base64')
            this.handleIncomingBytes(new Uint8Array(incoming))
          } catch (e) {
            console.error('Failed to parse incoming base64', e)
          }
        }
      },
      transactionId
    )
  }

  setupCustomMonitor: BleManager['monitorCharacteristicForDevice'] = (...args) =>
    this.manager.monitorCharacteristicForDevice(...args)

  finishMonitor = () => {
    this.isCharacteristicMonitorDisconnectExpected = true
    this.characteristicMonitor?.remove()
    this.incomingBuffer = null
    this.expectedLength = null
  }

  // -- Descriptor helpers (unchanged) --
  writeDescriptorForDevice = async (
    serviceUUID: UUID,
    characteristicUUID: UUID,
    descriptorUUID: UUID,
    data: Base64
  ) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager
      .writeDescriptorForDevice(this.device.id, serviceUUID, characteristicUUID, descriptorUUID, data)
      .catch(error => {
        this.onError(error)
      })
  }

  readDescriptorForDevice = async (serviceUUID: UUID, characteristicUUID: UUID, descriptorUUID: UUID) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager
      .readDescriptorForDevice(this.device.id, serviceUUID, characteristicUUID, descriptorUUID)
      .catch(error => {
        this.onError(error)
      })
  }

  getServicesForDevice = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.servicesForDevice(this.device.id).catch(error => {
      this.onError(error)
    })
  }

  getCharacteristicsForDevice = (serviceUUID: UUID) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.characteristicsForDevice(this.device.id, serviceUUID).catch(error => {
      this.onError(error)
    })
  }

  getDescriptorsForDevice = (serviceUUID: UUID, characteristicUUID: UUID) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.descriptorsForDevice(this.device.id, serviceUUID, characteristicUUID).catch(error => {
      this.onError(error)
    })
  }

  isDeviceConnected = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.isDeviceConnected(this.device.id)
  }

  isDeviceWithIdConnected = (id: DeviceId) => this.manager.isDeviceConnected(id).catch(console.error)

  getConnectedDevices = (expectedServices: UUID[]) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.connectedDevices(expectedServices).catch(error => {
      this.onError(error)
    })
  }

  requestMTUForDevice = (mtu: number) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.requestMTUForDevice(this.device.id, mtu).catch(error => {
      this.onError(error)
    })
  }

  onDeviceDisconnected = (listener: (error: BleError | null, device: Device | null) => void) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.onDeviceDisconnected(this.device.id, listener)
  }

  onDeviceDisconnectedCustom: BleManager['onDeviceDisconnected'] = (...args) =>
    this.manager.onDeviceDisconnected(...args)

  readRSSIForDevice = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.readRSSIForDevice(this.device.id).catch(error => {
      this.onError(error)
    })
  }

  getDevices = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.devices([this.device.id]).catch(error => {
      this.onError(error)
    })
  }

  cancelTransaction = (transactionId: TransactionId) => this.manager.cancelTransaction(transactionId)

  enable = () =>
    this.manager.enable().catch(error => {
      this.onError(error)
    })

  disable = () =>
    this.manager.disable().catch(error => {
      this.onError(error)
    })

  getState = () =>
    this.manager.state().catch(error => {
      this.onError(error)
    })

  onError = (error: BleError) => {
    switch (error.errorCode) {
      case BleErrorCode.BluetoothUnauthorized:
        this.requestBluetoothPermission()
        break
      case BleErrorCode.LocationServicesDisabled:
        this.showErrorToast('Location services are disabled')
        break
      default:
        this.showErrorToast(JSON.stringify(error, null, 4))
    }
  }

  requestConnectionPriorityForDevice = (priority: 0 | 1 | 2) => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.requestConnectionPriorityForDevice(this.device?.id, priority)
  }

  cancelDeviceConnection = () => {
    if (!this.device) {
      this.showErrorToast(deviceNotConnectedErrorText)
      throw new Error(deviceNotConnectedErrorText)
    }
    return this.manager.cancelDeviceConnection(this.device?.id)
  }

  requestBluetoothPermission = async () => {
    if (Platform.OS === 'ios') {
      return true
    }
    if (Platform.OS === 'android') {
      const apiLevel = parseInt(Platform.Version.toString(), 10)

      if (apiLevel < 31 && PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION) {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION)
        return granted === PermissionsAndroid.RESULTS.GRANTED
      }
      if (PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN && PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) {
        const result = await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
        ])

        return (
          result['android.permission.BLUETOOTH_CONNECT'] === PermissionsAndroid.RESULTS.GRANTED &&
          result['android.permission.BLUETOOTH_SCAN'] === PermissionsAndroid.RESULTS.GRANTED
        )
      }
    }

    this.showErrorToast('Permission have not been granted')

    return false
  }

  showErrorToast = (error: string) => {
    Toast.show({
      type: 'error',
      text1: 'Error',
      text2: error
    })
    console.error(error)
  }

  showSuccessToast = (info: string) => {
    Toast.show({
      type: 'success',
      text1: 'Success',
      text2: info
    })
  }

  // -----------------------
  // Encoding / Decoding
  // -----------------------

  /**
   * encodeJsonToBinary
   * Example deterministic binary layout:
   * [version:1][cmdLen:1][cmd:cmdLen bytes][timestamp:8 big-endian][count:1][values: count * 4 bytes float32 BE]
   */
  encodeJsonToBinary = (obj: JsonPayload): Uint8Array => {
    const version = (obj.version ?? 1) & 0xff
    const cmdBytes = Buffer.from(obj.cmd || '', 'utf8')
    const cmdLen = Math.min(255, cmdBytes.length)
    const timestamp = BigInt(obj.timestamp ?? Date.now())
    const vals = obj.values ?? []
    const count = Math.min(255, vals.length)

    const total = 1 + 1 + cmdLen + 8 + 1 + 4 * count
    const out = new Uint8Array(total)
    const view = new DataView(out.buffer)

    let offset = 0
    view.setUint8(offset, version)
    offset += 1
    view.setUint8(offset, cmdLen)
    offset += 1
    out.set(cmdBytes.slice(0, cmdLen), offset)
    offset += cmdLen
    // timestamp (uint64 big-endian)
    // DataView doesn't have setUint64; split into two 32-bit words
    const tsHigh = Number((timestamp >> BigInt(32)) & BigInt(0xffffffff))
    const tsLow = Number(timestamp & BigInt(0xffffffff))
    view.setUint32(offset, tsHigh, false)
    offset += 4
    view.setUint32(offset, tsLow, false)
    offset += 4
    view.setUint8(offset, count)
    offset += 1
    // values as float32 BE
    for (let i = 0; i < count; i++) {
      view.setFloat32(offset, vals[i], false)
      offset += 4
    }
    return out
  }

  /**
   * decodeBinaryToJson
   * Reverse of encodeJsonToBinary
   */
  decodeBinaryToJson = (buf: Uint8Array): JsonPayload | null => {
    try {
      const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
      let offset = 0
      const version = view.getUint8(offset)
      offset += 1
      const cmdLen = view.getUint8(offset)
      offset += 1
      const cmdBytes = buf.slice(offset, offset + cmdLen)
      const cmd = Buffer.from(cmdBytes).toString('utf8')
      offset += cmdLen
      const tsHigh = view.getUint32(offset, false)
      offset += 4
      const tsLow = view.getUint32(offset, false)
      offset += 4
      const timestamp = (BigInt(tsHigh) << BigInt(32)) + BigInt(tsLow)
      const count = view.getUint8(offset)
      offset += 1
      const values: number[] = []
      for (let i = 0; i < count; i++) {
        const v = view.getFloat32(offset, false)
        offset += 4
        values.push(v)
      }
      return {
        version,
        cmd,
        timestamp: Number(timestamp),
        values
      }
    } catch (e) {
      console.error('Failed decode binary to json', e)
      return null
    }
  }

  // -----------------------
  // Incoming reassembly
  // -----------------------

  private handleIncomingBytes = (chunk: Uint8Array) => {
    // If we have no expected length, chunk should start with 4-byte big-endian length header
    if (this.incomingBuffer === null && chunk.length >= 4) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      const declaredLen = view.getUint32(0, false) // big-endian
      const remaining = chunk.slice(4)

      this.expectedLength = declaredLen
      this.incomingBuffer = new Uint8Array(declaredLen)
      // copy initial bytes
      this.incomingBuffer.set(remaining, 0)
      const pos = remaining.length

      if (pos >= declaredLen) {
        // full message arrived in single chunk
        const full = this.incomingBuffer.slice(0, declaredLen)
        this.consumeFullMessage(full)
        this.incomingBuffer = null
        this.expectedLength = null
      } else {
        // waiting for more fragments; store current position in expectedLength? We'll track by slicing later
        // store an internal pointer by using expectedLength - remaining.length? For simplicity, we'll track how many bytes are already filled by using a temporary property:
        // We'll store filled bytes at the front; to keep code simple, set a small property:
        // But avoid extra fields: instead, keep an internal map by prefixing first bytes in buffer and using slice to compute how many are filled:
        // We'll rely on scanning for how many zeros vs non-zero isn't safe. So keep a pointer:
        // Save the filledCount into the first 4 bytes of a tiny header - but instead, simplest: store a field:
        // (Add filledCount property)
        ;(this as any)._filled = remaining.length
      }
    } else if (this.incomingBuffer !== null && this.expectedLength !== null) {
      // append chunk
      const filled = (this as any)._filled || 0
      const toWrite = Math.min(chunk.length, this.expectedLength - filled)
      this.incomingBuffer.set(chunk.slice(0, toWrite), filled)
      ;(this as any)._filled = filled + toWrite

      if ((this as any)._filled >= this.expectedLength) {
        const full = this.incomingBuffer.slice(0, this.expectedLength)
        this.consumeFullMessage(full)
        this.incomingBuffer = null
        this.expectedLength = null
        ;(this as any)._filled = 0
      }
      // if chunk had extra bytes beyond expectedLength, they are ignored (or could be start of next message)
    } else {
      // Not enough data to read header; ignore or buffer; for simplicity ignore
      console.warn('Received chunk but no state to handle it (too small or header missing)')
    }
  }

  private consumeFullMessage = (payload: Uint8Array) => {
    const obj = this.decodeBinaryToJson(payload)
    if (obj) {
      // notify listeners
      this.messageListeners.forEach(cb => {
        try {
          cb(obj)
        } catch (e) {
          console.error('message listener failed', e)
        }
      })
    }
  }

  // -----------------------
  // Listener management
  // -----------------------
  onJsonMessage = (cb: MessageCallback) => {
    this.messageListeners.add(cb)
    return () => this.messageListeners.delete(cb)
  }

  offJsonMessage = (cb: MessageCallback) => {
    this.messageListeners.delete(cb)
  }

  // -----------------------
  // Utility helpers
  // -----------------------
  private chunkUint8Array = (arr: Uint8Array, size: number): Uint8Array[] => {
    const res: Uint8Array[] = []
    for (let i = 0; i < arr.length; i += size) {
      res.push(arr.slice(i, i + size))
    }
    return res
  }
}

export const BLEService = new BLEServiceInstance()

// Usage example (not exported):
// BLEService.connectToDevice(deviceId).then(() => {
//   await BLEService.discoverAllServicesAndCharacteristicsForDevice();
//   BLEService.setupMonitor(SERVICE_UUID, CHAR_UUID, (err)=> console.error(err));
//   BLEService.onJsonMessage((msg) => console.log('Got JSON msg', msg));
//   BLEService.writeJsonObject(SERVICE_UUID, CHAR_UUID, { cmd: 'ping', values: [1.0, 2.5] });
// });
