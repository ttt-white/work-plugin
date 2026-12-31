#pragma once

#include <IOSurface/IOSurfaceRef.h>
#include <stdbool.h>
#include <stdint.h>

// Use a fresh, unpredictable bootstrap service name per helper. The caller
// owns the returned right (0 on failure); close it after the I/O loop ends.
uint32_t nv_listen(const char * _Nonnull name);
uint32_t nv_connect(const char * _Nonnull name);
void nv_close_listener(uint32_t listener);
void nv_close_sender(uint32_t sender);

// Send only after GPU completion. A successful send transfers a reference,
// not permission to reuse the buffer. Wait for a matching consumer ACK.
bool nv_send(uint32_t sender, IOSurfaceRef _Nonnull surface, uint64_t frame_id,
             uint64_t generation, uint32_t timeout_ms);

// Call off the UI thread. A timeout, invalid message or different sender
// returns NULL and leaves the output values unchanged.
IOSurfaceRef _Nullable nv_receive(uint32_t listener, int32_t expected_pid,
                                  uint64_t * _Nonnull frame_id,
                                  uint64_t * _Nonnull generation,
                                  uint32_t timeout_ms) CF_RETURNS_RETAINED;
