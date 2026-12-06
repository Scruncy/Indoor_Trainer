
import asyncio
import struct
from bleak import BleakClient

DEVICE_ADDRESS = "EF:72:54:72:43:BF"

CONTROL_UUID = "00002ad9-0000-1000-8000-00805f9b34fb"
POWER_RANGE_UUID = "00002ad8-0000-1000-8000-00805f9b34fb"

responses = asyncio.Queue()

RESULTS = {
    0x01: "Success",
    0x02: "Operation not supported",
    0x03: "Invalid parameter",
    0x04: "Operation failed",
    0x05: "Control not permitted"
}


def control_notification(sender, data):
    responses.put_nowait(bytes(data))


async def send_command(client, payload):

    # Remove any old responses
    while not responses.empty():
        responses.get_nowait()

    await client.write_gatt_char(
        CONTROL_UUID,
        payload,
        response=True
    )

    response = await asyncio.wait_for(
        responses.get(),
        timeout=5
    )

    if len(response) < 3 or response[0] != 0x80:
        raise RuntimeError(
            f"Unexpected trainer response: {response.hex()}"
        )

    if response[1] != payload[0]:
        raise RuntimeError(
            f"Unexpected response opcode: {response.hex()}"
        )

    result = response[2]

    if result != 0x01:
        raise RuntimeError(
            RESULTS.get(result, f"Unknown result {result}")
        )

    print("Trainer acknowledged:", RESULTS[result])


async def main():

    print("\nWahoo KICKR CORE - ERG TEST")
    print("=" * 40)

    target = int(input("Target power in watts (50-150): "))

    if not 50 <= target <= 150:
        print("For this first test, choose 50-150 watts.")
        return

    try:
        async with BleakClient(
            DEVICE_ADDRESS,
            timeout=20
        ) as client:

            print("\nConnected to KICKR CORE.")

            # Subscribe to control point indications
            await client.start_notify(
                CONTROL_UUID,
                control_notification
            )

            # Read supported power range
            power_range = await client.read_gatt_char(
                POWER_RANGE_UUID
            )

            minimum, maximum = struct.unpack_from(
                "<hh", power_range, 0
            )

            print(
                f"Trainer power range: {minimum} - {maximum} W"
            )

            if not minimum <= target <= maximum:
                raise ValueError(
                    "Target is outside trainer power range."
                )

            # Request control
            print("\nRequesting trainer control...")
            await send_command(client, bytes([0x00]))

            # Set ERG target power
            print(f"\nSetting target power to {target} W...")

            command = bytes([0x05]) + struct.pack(
                "<h", target
            )

            await send_command(client, command)

            print("\nERG TEST RUNNING")
            print(f"Target: {target} watts")
            print("Pedal smoothly for 20 seconds.")

            try:
                await asyncio.sleep(20)

            finally:
                # Stop/pause the trainer session
                print("\nStopping ERG test...")

                try:
                    await send_command(
                        client,
                        bytes([0x08, 0x01])
                    )
                except Exception as error:
                    print("Stop command warning:", error)

            await client.stop_notify(CONTROL_UUID)

            print("\nERG test finished.")

    except asyncio.CancelledError:
        raise

    except Exception as error:
        print("\nERROR:", error)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nProgram interrupted.")
