"""允许并发查询；库文件替换期间排空请求、导入线程和预热线程。"""
from contextlib import contextmanager
import threading


class ActivityGate:
    def __init__(self):
        self.cv=threading.Condition(); self.local=threading.local()
        self.readers=0; self.waiting=0; self.owner=None

    @contextmanager
    def shared(self, wait=True):
        nested=getattr(self.local,'depth',0)>0 or self.owner==threading.get_ident()
        available=True
        if not nested:
            with self.cv:
                if not wait and (self.owner is not None or self.waiting):available=False
                else:
                    self.cv.wait_for(lambda:self.owner is None and not self.waiting)
                    self.readers+=1
        if not available:
            yield False
            return
        self.local.depth=getattr(self.local,'depth',0)+1
        try: yield True
        finally:
            self.local.depth-=1
            if not nested:
                with self.cv:
                    self.readers-=1; self.cv.notify_all()

    @contextmanager
    def exclusive(self):
        if getattr(self.local,'depth',0):raise RuntimeError('维护必须在请求读锁外启动')
        with self.cv:
            self.waiting+=1
            try:self.cv.wait_for(lambda:self.owner is None and self.readers==0)
            finally:self.waiting-=1
            self.owner=threading.get_ident()
        try:yield
        finally:
            with self.cv:self.owner=None;self.cv.notify_all()
