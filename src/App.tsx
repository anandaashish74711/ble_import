// App.tsx
import React from 'react';
import { useEffect ,useState} from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Provider as PaperProvider,
  MD3LightTheme as DefaultTheme,
  Text,
  Button,
  Card,
  Surface,
  TextInput
} from 'react-native-paper';
import { BLEService } from "./BLEService"
import { Device } from 'react-native-ble-plx';



const HEART_RATE_SERVICE_UUID = "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
const HEART_RATE_MEASUREMENT_CHARACTERISTIC_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26a8"


export default function App() {
  const [connected, setConnected] = useState(false);
  const [monitoring, setMonitoring] = useState(false);
  const [heartRate, setHeartRate] = useState<number | null>(null);
  const [isProcessing, setIsProcessing] = useState(false)
   const [deviceName, setdeviceName] = useState<string>('ESP32-IoTWorkshop')

   useEffect(() => {
    //STEP = 01
    //Request android to give permission for Bluetooth
    BLEService.requestBluetoothPermission()
  }, [])


  useEffect(() => {
    const discoverDeviceServices = async () => {
      if (BLEService.device) {
        setIsProcessing(true)
        console.log(
          `Discovering services for device: ${BLEService.device.id || BLEService.device.name}`,
        )
        try {
          await BLEService.device.discoverAllServicesAndCharacteristics()
          console.log("Services and characteristics discovered successfully.")
        } catch (e: any) {
          console.error("Service discovery error:", e)
          console.log(`Discovery Error: ${e.message || "Unknown error during discovery"}`)
        } finally {
          setIsProcessing(false)
        }
      } else {
        console.log("Something went wrong")
      }
    }

    if (BLEService.device) {
      discoverDeviceServices()
    }

    return () => {
      BLEService.finishMonitor()
    }
  }, [BLEService.device])

  const onDeviceFund = async(device:Device)=> {
     if(device.name == deviceName.trim()){
      const Device = await BLEService.connectToDevice(device.id)
      if(Device){
      BLEService.onDeviceDisconnected(() => setConnected(false))
       setConnected(true)
      }
     }
  }


  // STEP 09
  // monitoring get value continously
  const toggleMonitoring = async () => {
  
    setIsProcessing(true)
    if (monitoring) {
      BLEService.finishMonitor()
      setMonitoring(false)
      setHeartRate(null)
    } else {
      try {
        BLEService.setupMonitor(
          HEART_RATE_SERVICE_UUID,
          HEART_RATE_MEASUREMENT_CHARACTERISTIC_UUID,
          (characteristic) => {
            if (characteristic && characteristic.value) handleHeartRateData(characteristic.value)
          },
          (error) => {
            console.log('onMonitoring', error)
          },
        )
        setMonitoring(true)
      } catch (e: any) {
        console.log(`Failed to start: ${e.message}`)
        setMonitoring(false)
      }
    }
    setIsProcessing(false)
  }

  // row base64 value actual value
   const handleHeartRateData = (base64Value: string) => {
      try {
      const rawData = atob(base64Value) // Native atob
      const data = JSON.parse(rawData)
      if (data && Array.isArray(data.H) && data.H.length >= 2) {
        setHeartRate(data.H[1])
      } else {
        console.log("Invalid heart rate data format.")
      }
    } catch (e) {
      console.error("Failed to parse heart rate data:", e)
      console.log("Error parsing heart rate data.")
    }
  }


  const connectToDevice =  async() => {
   await BLEService.scanDevices(
   onDeviceFund
   )
    
  };

  return (
    <PaperProvider theme={DefaultTheme}>
      <View style={styles.container}>
        <Text variant="headlineLarge" style={styles.title}>
          Heart Rate Monitor
        </Text>

        {/* Device Name Input */}
        <TextInput
          label="Device Name"
          value={deviceName}
          onChangeText={setdeviceName}
          style={styles.input}
          mode="outlined"
          disabled={connected}
        />

        <Card mode="elevated" style={styles.card}>
          <Card.Content>
            <Text variant="headlineLarge" style={styles.heartRateText}>
              {heartRate ? `${heartRate} BPM` : '-- BPM'}
            </Text>
            <Text variant="labelLarge" style={styles.subText}>
              {monitoring ? 'Monitoring...' : connected ? 'Ready to monitor' : 'Disconnected'}
            </Text>
          </Card.Content>
        </Card>

        <Surface style={styles.buttonContainer} elevation={4}>
          <Button
            mode="contained"
            onPress={connectToDevice}
            style={styles.button}
            buttonColor={connected ? '#ccc' : DefaultTheme.colors.primary}
            disabled={connected || !deviceName}
            icon="bluetooth-connect"
          >
            {connected ? 'Connected' : 'Connect'}
          </Button>

          <Button
            mode="contained-tonal"
            onPress={toggleMonitoring}
            style={styles.button}
            disabled={!connected}
            icon="heart-pulse"
          >
            {monitoring ? 'stop monitor':'start monitor'}
          </Button>
        </Surface>
      </View>
    </PaperProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    backgroundColor: '#f0f2f5',
  },
  title: {
    textAlign: 'center',
    marginBottom: 24,
    color: '#333',
    fontWeight:'bold'
  },
  card: {
    borderRadius: 20,
    marginBottom: 32,
    paddingVertical: 20,
  },
  heartRateText: {
    textAlign: 'center',
    color: '#d32f2f',
    fontWeight: 'bold',
  },
  subText: {
    textAlign: 'center',
    marginTop: 8,
    color: '#555',
  },
  buttonContainer: {
  flexDirection: 'row',
  flexWrap: 'wrap', 
  paddingVertical: 16,
  borderRadius: 16,
  backgroundColor: '#fff',
  gap: 16, 
},
  button: {
    flex: 1,
    marginHorizontal: 8,
    borderRadius: 10,
  },
  input: {
    marginBottom: 20,
    backgroundColor: '#fff',
  },
});
