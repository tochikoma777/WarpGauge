#include <ATen/cuda/CUDAContext.h>
#include <torch/extension.h>

template <typename scalar_t>
__global__ void silu_kernel(const scalar_t* x, scalar_t* out, int64_t n) {
  int64_t index = blockIdx.x * blockDim.x + threadIdx.x;
  if (index < n) {
    float value = static_cast<float>(x[index]);
    out[index] = static_cast<scalar_t>(value / (1.0f + expf(-value)));
  }
}

torch::Tensor silu_entry(torch::Tensor x) {
  TORCH_CHECK(x.is_cuda(), "input must be a CUDA tensor");
  auto out = torch::empty_like(x);
  int64_t n = x.numel();
  int threads = 256;
  int blocks = static_cast<int>((n + threads - 1) / threads);
  auto stream = at::cuda::getCurrentCUDAStream();
  AT_DISPATCH_FLOATING_TYPES_AND2(
      at::ScalarType::Half,
      at::ScalarType::BFloat16,
      x.scalar_type(),
      "warp_gauge_local_silu",
      [&] {
        silu_kernel<scalar_t><<<blocks, threads, 0, stream>>>(
            x.data_ptr<scalar_t>(), out.data_ptr<scalar_t>(), n);
      });
  return out;
}
