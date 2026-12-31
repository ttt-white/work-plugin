#include "transport.h"

#include <bsm/libbsm.h>
#include <mach/mach.h>
#include <servers/bootstrap.h>
#include <string.h>

enum { nv_frame_v0 = 0x4e560000 };

typedef struct {
    mach_msg_header_t header;
    mach_msg_body_t body;
    mach_msg_port_descriptor_t surface;
    uint64_t frame_id;
    uint64_t generation;
} nv_frame;

static mach_port_t bootstrap_right(const char *name, bool receive) {
    name_t service;
    if (!*name || strlcpy(service, name, sizeof(service)) >= sizeof(service)) {
        return MACH_PORT_NULL;
    }
    mach_port_t port = MACH_PORT_NULL;
    kern_return_t result = receive ? bootstrap_check_in(bootstrap_port, service, &port)
                                   : bootstrap_look_up(bootstrap_port, service, &port);
    return result == KERN_SUCCESS ? port : MACH_PORT_NULL;
}

uint32_t nv_listen(const char *name) { return bootstrap_right(name, true); }
uint32_t nv_connect(const char *name) { return bootstrap_right(name, false); }

void nv_close_listener(uint32_t listener) {
    if (MACH_PORT_VALID(listener)) {
        mach_port_mod_refs(mach_task_self(), listener, MACH_PORT_RIGHT_RECEIVE, -1);
    }
}

void nv_close_sender(uint32_t sender) {
    if (MACH_PORT_VALID(sender)) mach_port_deallocate(mach_task_self(), sender);
}

bool nv_send(uint32_t sender, IOSurfaceRef surface, uint64_t frame_id,
             uint64_t generation, uint32_t timeout_ms) {
    if (!MACH_PORT_VALID(sender)) return false;
    mach_port_t port = IOSurfaceCreateMachPort(surface);
    if (!MACH_PORT_VALID(port)) return false;
    nv_frame frame = {
        .header = {
            .msgh_bits = MACH_MSGH_BITS_COMPLEX | MACH_MSGH_BITS(MACH_MSG_TYPE_COPY_SEND, 0),
            .msgh_remote_port = sender,
            .msgh_size = sizeof(frame),
            .msgh_id = nv_frame_v0,
        },
        .body.msgh_descriptor_count = 1,
        .surface = {
            .name = port,
            .disposition = MACH_MSG_TYPE_COPY_SEND,
            .type = MACH_MSG_PORT_DESCRIPTOR,
        },
        .frame_id = frame_id,
        .generation = generation,
    };
    mach_msg_return_t result = mach_msg(&frame.header, MACH_SEND_MSG | MACH_SEND_TIMEOUT,
                                        sizeof(frame), 0, MACH_PORT_NULL, timeout_ms, MACH_PORT_NULL);
    // COPY_SEND leaves our right intact on both success and failure.
    mach_port_deallocate(mach_task_self(), port);
    return result == MACH_MSG_SUCCESS;
}

IOSurfaceRef nv_receive(uint32_t listener, int32_t expected_pid,
                        uint64_t *frame_id, uint64_t *generation, uint32_t timeout_ms) {
    if (!MACH_PORT_VALID(listener) || expected_pid <= 0) return NULL;
    struct {
        nv_frame frame;
        mach_msg_audit_trailer_t trailer;
    } message = {0};
    nv_frame *f = &message.frame;
    mach_msg_option_t options = MACH_RCV_MSG | MACH_RCV_TIMEOUT |
        MACH_RCV_TRAILER_TYPE(MACH_MSG_TRAILER_FORMAT_0) |
        MACH_RCV_TRAILER_ELEMENTS(MACH_RCV_TRAILER_AUDIT);
    if (mach_msg(&f->header, options, 0, sizeof(message), listener, timeout_ms,
                 MACH_PORT_NULL) != MACH_MSG_SUCCESS) return NULL;

    IOSurfaceRef surface = NULL;
    // The kernel writes the audit trailer after msgh_size, not at a fixed
    // offset. Check the exact wire size before trusting the trailer position.
    if (f->header.msgh_size == sizeof(*f) && f->header.msgh_id == nv_frame_v0 &&
        f->header.msgh_remote_port == MACH_PORT_NULL &&
        MACH_MSGH_BITS_IS_COMPLEX(f->header.msgh_bits) &&
        f->body.msgh_descriptor_count == 1 && f->surface.type == MACH_MSG_PORT_DESCRIPTOR &&
        f->surface.disposition == MACH_MSG_TYPE_PORT_SEND && MACH_PORT_VALID(f->surface.name) &&
        message.trailer.msgh_trailer_type == MACH_MSG_TRAILER_FORMAT_0 &&
        message.trailer.msgh_trailer_size >= sizeof(message.trailer) &&
        audit_token_to_pid(message.trailer.msgh_audit) == expected_pid) {
        surface = IOSurfaceLookupFromMachPort(f->surface.name);
        if (surface) {
            *frame_id = f->frame_id;
            *generation = f->generation;
        }
    }
    // Lookup retains the surface but does not release the received right.
    // Also release descriptors on rejected messages.
    mach_msg_destroy(&f->header);
    return surface;
}
