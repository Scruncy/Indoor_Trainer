
import asyncio
import struct
from bleak import BleakClient

DEVICE_ADDRESS = "EF:72:54:72:43:BF"

# Bluetooth Indoor Bike Data characteristic
BIKE_DATA_UUID = "00002ad2-0000-1000-8000-00805f9b34fb"


def parse_bike_data(data):

    flags = struct.unpack_from("<H", data, 0)[0]
    offset = 2

    result = {
        "speed": None,
        "cadence": None,
        "power": None,
        "resistance": None
    }

    def read_uint16():
        nonlocal offset
        value = struct.unpack_from("<H", data, offset)[0]
        offset += 2
        return value

    # Instantaneous speed (omitted if bit 0 is set)
    if not (flags & (1 << 0)):
        result["speed"] = read_uint16() / 100

    # Average speed
    if flags & (1 << 1):
        read_uint16()

    # Instantaneous cadence
    if flags & (1 << 2):
        result["cadence"] = read_uint16() / 2

    # Average cadence
    if flags & (1 << 3):
        read_uint16()

    # Total distance
    if flags & (1 << 4):
        offset += 3

    # Resistance level
    if flags & (1 << 5):
        result["resistance"] = (
            struct.unpack_from("<h", data, offset)[0] / 10
        )
        offset += 2

    # Instantaneous power
    if flags & (1 << 6):
        result["power"] = struct.unpack_from(
            "<h", data, offset
        )[0]
        offset += 2

    return result


def notification_handler(sender, data):

    try:
        values = parse_bike_data(data)

        speed = values["speed"]
        cadence = values["cadence"]
        power = values["power"]

        print(
            f"\r"
            f"Power: {power if power is not None else '--'} W | "
            f"Cadence: {cadence if cadence is not None else '--'} RPM | "
            f"Speed: {speed if speed is not None else '--'} km/h",
            end="",
            flush=True
        )

    except (ValueError, IndexError, struct.error) as error:
        print("\nData parsing error:", error)


async def main():

    print("\nConnecting to Wahoo KICKR CORE...")

    try:
        async with BleakClient(DEVICE_ADDRESS) as client:

            print("Connected!")

            print("\nStarting live cycling data...")
            print("Start pedalling to generate data.")
            print("Press CTRL+C to stop.\n")

            await client.start_notify(
                BIKE_DATA_UUID,
                notification_handler
            )

            try:
                await asyncio.sleep(60)

            finally:
                await client.stop_notify(BIKE_DATA_UUID)

    except Exception as error:
        print("\nBluetooth error:", error)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nTraining stopped.")
