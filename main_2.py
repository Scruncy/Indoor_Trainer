
import asyncio
from bleak import BleakClient

# Your KICKR CORE Bluetooth address
DEVICE_ADDRESS = "EF:72:54:72:43:BF"

async def main():

    print("\nConnecting to Wahoo KICKR CORE...")

    try:
        async with BleakClient(DEVICE_ADDRESS, timeout=20) as client:

            print("\nCONNECTED!")
            print("Connection status:", client.is_connected)

            print("\nBluetooth services:")
            print("=" * 60)

            for service in client.services:

                print("\nSERVICE:")
                print("UUID:", service.uuid)
                print("Description:", service.description)

                for char in service.characteristics:

                    print("\n  CHARACTERISTIC:")
                    print("  UUID:", char.uuid)
                    print("  Description:", char.description)
                    print("  Properties:", char.properties)

            print("\n")
            print("Service inspection completed.")

    except Exception as error:
        print("\nConnection failed:")
        print(error)

asyncio.run(main())
