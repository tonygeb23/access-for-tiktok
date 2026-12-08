"""One copy at a time: the mutex half, in this process.

Adapted from Bearings' tests/test_singleinstance.py. The other half (a
second launch finds and reopens the first window) needs real windows and is
in tests/ui_launch.py, on a private desktop. These use a test slug, so a
copy of Access for TikTok that is really running is never disturbed.
"""
import os

import _run  # noqa: F401
from ttaccess.singleinstance import SingleInstance

SLUG = "AccessForTikTokTest%d" % os.getpid()


def test_the_second_copy_sees_the_first():
    first = SingleInstance(SLUG)
    try:
        assert not first.already_running
        second = SingleInstance(SLUG)
        assert second.already_running
        second.release()
    finally:
        first.release()


def test_after_the_first_closes_a_new_copy_starts():
    first = SingleInstance(SLUG + "b")
    first.release()
    again = SingleInstance(SLUG + "b")
    try:
        assert not again.already_running
    finally:
        again.release()


def test_names_follow_the_frozen_slug():
    from ttaccess import constants as C
    probe = SingleInstance(SLUG + "d")
    try:
        assert probe.mutex_name == "Local\\TGStudios.%sd.SingleInstance" % SLUG
        assert probe.window_tag == "TGStudios.%sd.MainWindow" % SLUG
    finally:
        probe.release()
    assert C.INSTANCE_SLUG == "AccessForTikTok"


def test_the_test_runner_sees_a_running_copy():
    """ui_launch and run_all refuse to start the whole program while the
    session's one-copy lock is held, instead of colliding with it."""
    import private_run
    from ttaccess import constants as C
    assert private_run.MUTEX == "Local\\TGStudios.%s.SingleInstance" % C.INSTANCE_SLUG
    if private_run.app_running():
        return      # a real Access for TikTok is open: nothing to prove, nothing to disturb
    lock = SingleInstance(C.INSTANCE_SLUG)
    try:
        assert private_run.app_running()
    finally:
        lock.release()
    assert not private_run.app_running()


def test_nothing_running_finds_no_window():
    probe = SingleInstance(SLUG + "c")
    try:
        assert probe.find_existing() is None
        assert probe.raise_existing() is False
    finally:
        probe.release()


if __name__ == "__main__":
    _run.main(globals())
