
import asyncio
from bleak import BleakClient

DEVICE_ADDRESS = "EF:72:54:72:43:BF"

CONTROL_POINT_UUID = "00002ad9-0000-1000-8000-00805f9b34fb"


async def main():

    print("Connecting to KICKR CORE...")

    try:
        async with BleakClient(
            DEVICE_ADDRESS,
            timeout=20
        ) as client:

            print("Connected:", client.is_connected)

            print("\nChecking for FTMS Control Point...")

            try:
                characteristic = client.services.get_characteristic(
                    CONTROL_POINT_UUID
                )

                if characteristic is None:
                    print("Control Point NOT FOUND.")
                    return

                print("Control Point FOUND!")
                print("UUID:", characteristic.uuid)
                print("Properties:", characteristic.properties)

            except Exception as error:
                print("Could not inspect Control Point:", error)

    except Exception as error:
        print("Connection failed:", error)


asyncio.run(main())
