
import asyncio
import struct
from bleak import BleakClient

DEVICE_ADDRESS = "EF:72:54:72:43:BF"

CONTROL_UUID = "00002ad9-0000-1000-8000-00805f9b34fb"


async def main():

    # Ask for target power before connecting
    watts = int(input("Enter your target ERG watts: "))

    if watts < 0 or watts > 2000:
        print("Invalid watt value.")
        return

    async with BleakClient(DEVICE_ADDRESS) as client:

        print("\nConnected to KICKR CORE!")

        responses = asyncio.Queue()

        def notification_handler(sender, data):
            if len(data) >= 3 and data[0] == 0x80:
                responses.put_nowait(bytes(data))

        await client.start_notify(
            CONTROL_UUID, notification_handler
        )

        async def send_command(command):

            while not responses.empty():
                responses.get_nowait()

            await client.write_gatt_char(
                CONTROL_UUID, command, response=True
            )

            response = await asyncio.wait_for(
                responses.get(), timeout=5
            )

            if response[1] != command[0]:
                raise RuntimeError("Unexpected response")

            if response[2] != 0x01:
                raise RuntimeError(
                    f"Command rejected: {response.hex()}"
                )

            print("Trainer acknowledged command.")

        try:
            # Request control
            print("Requesting trainer control...")
            await send_command(bytes([0x00]))

            # Set target power
            print(f"Setting ERG to {watts} W...")
            await send_command(
                bytes([0x05]) + struct.pack("<h", watts)
            )

            # Start ERG
            print("Starting ERG mode...")
            await send_command(bytes([0x07]))

            print(f"\nERG RUNNING AT {watts} W")
            print("Pedal to feel the resistance.")
            print("Press ENTER to stop.")

            await asyncio.to_thread(input)

        finally:
            print("\nStopping trainer...")
            try:
                await send_command(bytes([0x08, 0x01]))
            except Exception as error:
                print("Stop command error:", error)

            await client.stop_notify(CONTROL_UUID)

            print("Disconnected.")

if __name__ == "__main__":
    asyncio.run(main())
