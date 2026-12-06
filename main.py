
import asyncio
from bleak import BleakScanner

async def main():
    print("\nSearching for Bluetooth devices...")
    print("Please wait 10 seconds.\n")

    devices = await BleakScanner.discover(timeout=10)

    found = False

    for device in devices:
        name = device.name or "Unknown"

        if "KICKR" in name.upper() or "WAHOO" in name.upper():
            print("--------------------------------")
            print("Wahoo device found!")
            print("Name:   ", name)
            print("Address:", device.address)
            found = True

    if not found:
        print("No Wahoo device found.")
        print("Check power and Bluetooth.")

asyncio.run(main())
