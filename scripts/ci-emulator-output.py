"""Read the CI emulator's speaker stream over loopback, independent of the Linux sound driver."""
import sys
import grpc
from speaker_pb2 import AudioFormat, AudioPacket

with grpc.insecure_channel('127.0.0.1:8556') as channel:
    stream = channel.unary_stream('/android.emulation.control.EmulatorController/streamAudio',
        request_serializer=AudioFormat.SerializeToString, response_deserializer=AudioPacket.FromString)
    with open(sys.argv[1], 'wb', buffering=0) as output:
        for packet in stream(AudioFormat(samplingRate=8000, channels=0, format=1)):
            output.write(packet.audio)
