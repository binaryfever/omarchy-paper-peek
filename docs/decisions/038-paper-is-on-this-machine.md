# Paper is on this machine

Three smaller things from the second pass of the sweep in decision 037.

## The address is a local one

`paperAddress` was checked for its shape, a host and a port, and took any host. A settings file could point the helper at another machine, and every request would go there in plain HTTP. Paper Desktop serves its MCP on the machine it runs on, so the setting now takes `127.0.0.1`, `localhost` or `[::1]` and nothing else. Any other host logs the usual warning and falls back to `127.0.0.1:29979`. The port is still free.

`PAPER_MCP_URL` is unchanged. It is read when someone runs `scripts/paper-fetch` themselves, and the tests use it to reach their own local server. With decision 037's `redirect: "error"`, a local address now stays local.

## The listing says what it needs

The review of `d475ac6` noted that the plugin needs the separate Paper Desktop app. The README has said so since it was written, but the marketplace shows the manifest's description. That now ends "Requires Paper Desktop".

## The settings watcher backs off

`Drawer.qml` runs `inotifywait` on the settings directory and started it again two seconds after any exit, for ever. Omarchy depends on `inotify-tools` and the helper creates the directory, so it took a deleted directory to see it, but then the shell spawned a process every two seconds until it was restarted. Each retry now waits twice as long as the one before, up to five minutes.

## The watcher follows the directory

Testing the back-off found that there was nothing to back off from. `inotifywait -m` does not exit when the directory it watches is removed or renamed. It keeps running and hears nothing, and a directory made again under the same name is a different one, so a settings file written there changed nothing until the shell was restarted.

The watcher now also asks for `delete_self` and `move_self`, and the line for either one stops it. The retry no longer starts the watcher itself. It reloads the settings: the helper makes the directory again, the reload picks up whatever changed while nothing was watching, and the watcher starts when the helper is done. A watcher that ran for ten seconds before it ended puts the wait back to two seconds.

Measured in the live shell, with the directory empty. After `rmdir` the directory was back and a new watcher was running within four seconds. After a rename, the same. With the directory made unreadable and the watcher ended, new watchers were tried 2, 6, 14 and 30 seconds later, and one was running again within a minute of the directory being readable.

## The watcher ends with the shell

`inotifywait -m` runs until it is told to stop. A shell that exits cleanly stops it. A shell that crashes does not, and the watcher is left under systemd for good. On 6 December the shell aborted twelve times in two minutes while a monitor's scale was changing, and on 7 December twelve watchers from those shells were still running. The command is now `setpriv --pdeathsig TERM inotifywait ...`, so the kernel ends the watcher when the shell that started it dies. `setpriv` is in util-linux.

Measured in a throwaway Quickshell instance holding one watcher of each kind: both ran normally, and after `kill -9` on that instance the plain one was still running and the `setpriv` one was gone.

## Proof

`127.0.0.1:29980`, `LOCALHOST:1` and `[::1]:65535` are kept with no warning. `10.0.0.8:29980`, `example.com:80`, `127.0.0.1.example.com:29979`, `127.0.0.2:29979`, `[fe80::1]:29979` and `0.0.0.0:29979` each fall back to the default and warn.

Every `src/*.test.ts` printed `ok`.
