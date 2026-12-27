# which numbers in the emulator go up about 60 times a second? (one of them counts the pictures it draws)
import ctypes, ctypes.wintypes as W, sys, time, numpy as np
k=ctypes.windll.kernel32; k.OpenProcess.restype=W.HANDLE; pid=int(sys.argv[1]); base=int(sys.argv[2],16); h=k.OpenProcess(0x1010,False,pid)
def snap():
    n=0x6E12000-0xE03000; b=ctypes.create_string_buffer(n); r=ctypes.c_size_t(); k.ReadProcessMemory(W.HANDLE(h),ctypes.c_void_p(base+0xE03000),b,ctypes.c_size_t(n),ctypes.byref(r)); return time.perf_counter(),np.frombuffer(b,np.uint32).astype(np.int64)
t0,a=snap(); time.sleep(2); t1,b=snap(); time.sleep(2); t2,c=snap()
x=(b-a)/(t1-t0); y=(c-b)/(t2-t1); i=np.nonzero((np.abs(x-59.6)<3)&(np.abs(y-59.6)<3))[0]
for j in i[:40]: print(hex(0xE03000+int(j)*4), int(c[j]), round(x[j],1), round(y[j],1))
